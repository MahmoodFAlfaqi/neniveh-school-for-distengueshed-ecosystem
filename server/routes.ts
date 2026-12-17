import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import crypto from "crypto";
import { storage } from "./storage";
import { db } from "./db";
import { eq } from "drizzle-orm";
import { 
  type User,
  users,
  posts,
  studySources,
  insertUserSchema,
  insertPostSchema,
  insertEventSchema,
  insertEventRsvpSchema,
  insertScheduleSchema,
  insertTeacherSchema,
  insertTeacherReviewSchema,
  insertTeacherFeedbackSchema,
  insertScopeSchema,
  insertPostCommentSchema,
  insertEventCommentSchema,
  insertAdminStudentIdSchema,
  insertPostAccuracyRatingSchema,
  insertFriendshipSchema,
  insertChatMessageSchema,
  insertContentViolationSchema,
  insertUserPunishmentSchema,
  insertStudySourceSchema,
} from "@shared/schema";
import bcrypt from "bcrypt";
import { z } from "zod";
import { requireModeration, moderateContentEnhanced, calculatePunishment } from "./moderation";
import { uploadSingle, getMediaType, serveUpload, deleteUploadedFile } from "./upload";
import { registerComplaintRoutes, allowWhileWaiting, getSiteMode } from "./complaints";
import { registerFormRoutes } from "./forms";
import { staffAccessFor, isStaffRole } from "./staff";

// Authentication middleware (allows both logged-in users and visitors)
function requireAuth(req: Request, res: Response, next: NextFunction) {
  // Allow visitors with session-only access
  if (req.session.isVisitor) {
    return next();
  }
  
  // Require userId for regular users
  if (!req.session.userId) {
    return res.status(401).json({ message: "Authentication required" });
  }
  next();
}

// Admin role middleware
async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Authentication required" });
  }
  
  const user = await storage.getUser(req.session.userId);
  if (!user || user.role !== "admin") {
    return res.status(403).json({ message: "Admin privileges required" });
  }
  
  next();
}

// Non-visitor middleware (prevent read-only visitors from making changes)
async function visitorReadOnlyMessage() {
  const open = (await getSiteMode().catch(() => "complaints")) === "open";
  return open
    ? "Visitors can only look around. Sign in as a student or teacher to take part."
    : "Visitors can only look around. Accounts open once the principal approves the site.";
}

async function requireNonVisitor(req: Request, res: Response, next: NextFunction) {
  // Guest visitors have a session but no user id
  if (req.session.isVisitor && !req.session.userId) {
    return res.status(403).json({ message: await visitorReadOnlyMessage() });
  }

  if (!req.session.userId) {
    return res.status(401).json({ message: "Authentication required" });
  }
  
  const user = await storage.getUser(req.session.userId);
  if (!user) {
    return res.status(401).json({ message: "User not found" });
  }

  if (user.role === "visitor") {
    return res.status(403).json({ message: await visitorReadOnlyMessage() });
  }

  // Enforce bans: suspended accounts are read-only until the ban expires
  if (user.accountStatus === "suspended") {
    const ban = await storage.getActiveBan(user.id);
    if (ban) {
      const until = ban.banUntil ? ` until ${ban.banUntil.toISOString()}` : " permanently";
      return res.status(403).json({ message: `Your account is suspended${until}.` });
    }
    await storage.liftExpiredSuspension(user.id);
  }

  next();
}

// Real accounts only (not visitors). Used for pages with students' personal details,
// which must not be readable by anyone on the internet. Unlike requireNonVisitor this
// still lets suspended accounts read.
async function requireMember(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    if (req.session.isVisitor) {
      return res.status(403).json({ message: "Sign in with a school account to see this." });
    }
    return res.status(401).json({ message: "Authentication required" });
  }
  const user = await storage.getUser(req.session.userId);
  if (!user) {
    return res.status(401).json({ message: "User not found" });
  }
  if (user.role === "visitor") {
    return res.status(403).json({ message: "Sign in with a school account to see this." });
  }
  next();
}

// Scope access check that also handles session-only visitors (public scope only)
async function canAccessScope(req: Request, scopeId: string | null | undefined): Promise<boolean> {
  if (!scopeId) return true;
  if (!req.session.userId) {
    const scope = await storage.getScope(scopeId);
    return scope?.type === "public";
  }
  return storage.hasAccessToScope(req.session.userId, scopeId);
}

// Posts and events in a grade/class scope are only for people holding that scope's key
async function canAccessPost(req: Request, postId: string): Promise<boolean> {
  const post = await storage.getPost(postId);
  return !!post && canAccessScope(req, post.scopeId);
}

async function canAccessEvent(req: Request, eventId: string): Promise<boolean> {
  const event = await storage.getEvent(eventId);
  return !!event && canAccessScope(req, event.scopeId);
}

async function isAdminSession(req: Request): Promise<boolean> {
  if (!req.session.userId) return false;
  const user = await storage.getUser(req.session.userId);
  return user?.role === "admin";
}

const MIN_PASSWORD_LENGTH = 8;

// Admin sign-up code. The owner can set one on the Admin page (stored hashed in settings).
// Until then it comes from the ADMIN_REGISTRATION_CODE setting on the server. With neither,
// admin sign-up is closed. There is deliberately no built-in default.
async function adminSignupCode(): Promise<{ hash: string } | { plain: string } | null> {
  const stored = await storage.getSetting("adminRegistrationCodeHash");
  if (stored?.value) return { hash: stored.value };
  const fromEnv = process.env.ADMIN_REGISTRATION_CODE;
  if (fromEnv && fromEnv.length > 0) return { plain: fromEnv };
  return null;
}

function sameText(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function verifyAdminCode(code: string): Promise<boolean> {
  const expected = await adminSignupCode();
  if (!expected) return false;
  if ("hash" in expected) return bcrypt.compare(code, expected.hash);
  return sameText(code, expected.plain);
}

// The first admin to sign in becomes the owner (full privileges, cannot be demoted or deleted)
async function claimOwnerIfAdmin(user: { id: string; role: string }) {
  if (user.role === "admin") {
    await storage.claimOwnershipIfUnset(user.id);
  }
}

async function isOwnerSession(req: Request): Promise<boolean> {
  if (!req.session.userId) return false;
  const [ownerId, user] = await Promise.all([storage.getOwnerId(), storage.getUser(req.session.userId)]);
  return user?.role === "admin" && ownerId === user.id;
}

async function requireOwner(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Authentication required" });
  }
  if (!(await isOwnerSession(req))) {
    return res.status(403).json({ message: "Only the owner can do this" });
  }
  next();
}

// Safe subset of a user record for other users to see (never password/email/phone)
function toPublicUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    grade: user.grade,
    className: user.className,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    credibilityScore: user.credibilityScore,
    reputationScore: user.reputationScore,
    accountStatus: user.accountStatus,
    isParliamentMember: user.isParliamentMember,
  };
}

// Teacher registration codes and admin notes are admin-only
function toPublicTeacher<T extends { teacherId: string | null; adminNotes: string | null }>(teacher: T) {
  const { teacherId, adminNotes, ...rest } = teacher;
  return { ...rest, hasTeacherId: !!teacherId };
}

const SCHEDULE_EDITORS_ONLY = "Only teacher admins, the principal and the owner can edit schedules";

// Principal first, then teacher admins, then teachers (each group in its original order)
function sortStaffFirst<T extends { staffRole: string }>(list: T[]): T[] {
  const rank = (r: string) => (r === "principal" ? 0 : r === "teacher_admin" ? 1 : 2);
  return list
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t.staffRole) - rank(b.t.staffRole) || a.i - b.i)
    .map(({ t }) => t);
}

// Session fixation protection: issue a fresh session id on every login
function regenerateSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

// Only students rate teachers (teachers and admins cannot rate themselves or colleagues)
async function requireStudent(req: Request, res: Response, next: NextFunction) {
  const user = req.session.userId ? await storage.getUser(req.session.userId) : undefined;
  if (user?.role !== "student") {
    return res.status(403).json({ message: "Only students can rate teachers" });
  }
  next();
}

export async function registerRoutes(app: Express): Promise<Server> {
  // ==================== AUTHENTICATION ====================
  
  // Register
  // While waiting for the principal: only student IDs an admin marked as Parliament can sign up
  const parliamentStudentId = allowWhileWaiting(async (req) => {
    const id = typeof req.body?.studentId === "string" ? req.body.studentId.trim() : "";
    return !!id && !!(await storage.getStudentIdRecord(id))?.isParliamentMember;
  });
  // ...and only Parliament members can sign in through the student sign-in
  const parliamentUsername = allowWhileWaiting(async (req) => {
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    return !!username && !!(await storage.getUserByUsername(username))?.isParliamentMember;
  });

  app.post("/api/auth/register", parliamentStudentId, async (req, res) => {
    try {
      // Only the sign-up fields; everything else (teacher link, scores, flags) is set by the server
      const userData = insertUserSchema
        .pick({ username: true, studentId: true, email: true, password: true, phone: true })
        .parse(req.body);
      console.log("[REGISTER] Registration attempt for:", userData.username, "with studentId:", userData.studentId);
      
      // Check if username already exists
      const existingByUsername = await storage.getUserByUsername(userData.username);
      if (existingByUsername) {
        console.log("[REGISTER] Username already taken:", userData.username);
        return res.status(400).json({ message: "Username already taken" });
      }
      
      // Check if email already exists
      const existingByEmail = await storage.getUserByEmail(userData.email);
      if (existingByEmail) {
        console.log("[REGISTER] Email already registered:", userData.email);
        return res.status(400).json({ message: "Email already registered" });
      }
      
      console.log("[REGISTER] Creating user...");
      // Create user (will validate student ID and assign it automatically)
      const user = await storage.createUser(userData);
      console.log("[REGISTER] User created successfully:", user.id);
      
      // Set session
      await regenerateSession(req);
      req.session.userId = user.id;
      await claimOwnerIfAdmin(user);

      // Don't send password back
      const { password, ...userWithoutPassword } = user;
      
      res.json({ 
        message: "Registration successful",
        user: userWithoutPassword 
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        console.log("[REGISTER] Validation error:", error.errors);
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      
      // Handle student ID validation errors (return 400, not 500)
      if (error instanceof Error) {
        const message = error.message;
        console.log("[REGISTER] Registration error:", message);
        
        // These are validation errors, not server errors
        if (message.includes("Student ID") || message.includes("Username does not match")) {
          return res.status(400).json({ message });
        }
      }
      
      // Only use 500 for unexpected errors
      console.error("[REGISTER] Unexpected error:", error);
      console.error("[REGISTER] Error stack:", error instanceof Error ? error.stack : "No stack");
      res.status(500).json({ 
        message: "Registration failed. Please try again.",
      });
    }
  });
  
  // Login (username + password)
  app.post("/api/auth/login", parliamentUsername, async (req, res) => {
    try {
      const { username, password, rememberMe } = req.body;
      
      if (!username || !password) {
        console.log("[AUTH] Missing credentials");
        return res.status(400).json({ message: "Username and password required" });
      }
      
      if (await storage.isAccountLocked(username)) {
        return res.status(429).json({
          message: "Account locked due to too many failed attempts. Please try again in 15 minutes."
        });
      }

      const user = await storage.getUserByUsername(username);
      if (!user) {
        await storage.recordFailedLogin(username);
        return res.status(401).json({ message: "Invalid credentials" });
      }

      const passwordMatch = await bcrypt.compare(password, user.password);

      if (!passwordMatch) {
        await storage.recordFailedLogin(username);
        return res.status(401).json({ message: "Invalid credentials" });
      }

      await storage.clearFailedLoginAttempts(username);

      // Set session
      await regenerateSession(req);
      req.session.userId = user.id;
      await claimOwnerIfAdmin(user);
console.log("[AUTH] Session set:", req.session.userId);
      
      // Handle remember me for students (same as admins)
      if (rememberMe) {
        const token = crypto.randomBytes(32).toString('hex');
        await storage.createRememberMeToken(user.id, token);
        
        // Set remember-me cookie (7 days)
        res.cookie('remember_token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
          sameSite: 'lax'
        });
      }
      
      // Don't send password back
      const { password: _, ...userWithoutPassword } = user;
      
      res.json({ 
        message: "Login successful",
        user: userWithoutPassword 
      });
    } catch (error) {
      console.error("Login error:", error);
      res.status(500).json({ message: "Login failed" });
    }
  });

  // Admin Register (requires scientific question answer)
  app.post("/api/auth/admin/register", async (req, res) => {
    try {
      const { scientificAnswer, username, password, name, email } = req.body;
      
      if (!scientificAnswer || !username || !password || !name || !email) {
        return res.status(400).json({ message: "All fields are required" });
      }

      if (password.length < MIN_PASSWORD_LENGTH) {
        return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
      }

      if (!(await adminSignupCode())) {
        return res.status(403).json({ message: "Admin sign-up is closed. Ask the site owner to set an admin sign-up code." });
      }

      if (await storage.isAccountLocked(`admin-register:${req.ip}`)) {
        return res.status(429).json({ message: "Too many attempts. Please try again in 15 minutes." });
      }

      if (!(await verifyAdminCode(scientificAnswer))) {
        await storage.recordFailedLogin(`admin-register:${req.ip}`);
        return res.status(401).json({ message: "Incorrect administration code" });
      }
      
      // Check if username already exists
      const existingByUsername = await storage.getUserByUsername(username);
      if (existingByUsername) {
        return res.status(400).json({ message: "Username already taken" });
      }
      
      // Check if email already exists
      const existingByEmail = await storage.getUserByEmail(email);
      if (existingByEmail) {
        return res.status(400).json({ message: "Email already registered" });
      }

      // Create admin account
      const hashedPassword = await bcrypt.hash(password, 10);
      const [admin] = await db.insert(users).values({
        username,
        password: hashedPassword,
        name,
        email,
        studentId: `ADMIN_${Date.now()}`, // Unique admin student ID
        role: "admin",
        credibilityScore: 100,
        reputationScore: 0,
        accountStatus: "active",
      }).returning();
      
      // Set session
      await regenerateSession(req);
      req.session.userId = admin.id;
      await claimOwnerIfAdmin(admin);

      const { password: _, ...adminWithoutPassword } = admin;
      
      res.json({ 
        message: "Admin account created successfully",
        user: adminWithoutPassword 
      });
    } catch (error) {
      console.error("Admin registration error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      const errorType = error instanceof Error ? error.constructor.name : "Unknown";
      console.error(`Error type: ${errorType}`);
      console.error(`Error message: ${errorMsg}`);
      if (error instanceof Error && error.stack) {
        console.error("Stack trace:", error.stack);
      }
      
      // Provide more specific error messages
      let userMessage = "Admin registration failed";
      if (errorMsg.includes("unique") || errorMsg.includes("already exists")) {
        userMessage = "Username or email already registered";
      } else if (errorMsg.includes("database") || errorMsg.includes("connection")) {
        userMessage = "Database connection error - please try again";
      }
      
      res.status(500).json({ 
        message: userMessage
      });
    }
  });

  // Admin Login (username + password + optional remember-me)
  app.post("/api/auth/admin/login", async (req, res) => {
    try {
      const { username, password, rememberMe } = req.body;
      
      if (!username || !password) {
        return res.status(400).json({ message: "Username and password required" });
      }

      // Check if account is locked
      const isLocked = await storage.isAccountLocked(username);
      if (isLocked) {
        return res.status(429).json({ 
          message: "Account locked due to too many failed attempts. Please try again in 15 minutes." 
        });
      }
      
      const user = await storage.getUserByUsername(username);
      if (!user || user.role !== "admin") {
        await storage.recordFailedLogin(username);
        return res.status(401).json({ message: "Invalid admin credentials" });
      }
      
      const passwordMatch = await bcrypt.compare(password, user.password);
      
      if (!passwordMatch) {
        await storage.recordFailedLogin(username);
        const attempts = await storage.getFailedLoginAttempts(username);
        const remaining = attempts ? Math.max(0, 3 - attempts.attemptCount) : 3;
        return res.status(401).json({ 
          message: `Invalid credentials. ${remaining} attempt(s) remaining.` 
        });
      }
      
      // Successful login - clear failed attempts
      await storage.clearFailedLoginAttempts(username);
      
      // Set session
      await regenerateSession(req);
      req.session.userId = user.id;
      await claimOwnerIfAdmin(user);

      // Handle remember-me functionality
      if (rememberMe) {
        const token = crypto.randomBytes(32).toString('hex');
        await storage.createRememberMeToken(user.id, token);
        
        // Set remember-me cookie (7 days)
        res.cookie('remember_token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
          sameSite: 'lax'
        });
      }
      
      const { password: _, ...userWithoutPassword } = user;
      
      res.json({ 
        message: "Login successful",
        user: userWithoutPassword 
      });
    } catch (error) {
      console.error("Admin login error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      const errorType = error instanceof Error ? error.constructor.name : "Unknown";
      console.error(`Error type: ${errorType}, Message: ${errorMsg}`);
      if (error instanceof Error && error.stack) {
        console.error("Stack trace:", error.stack);
      }
      res.status(500).json({ 
        message: "Admin login failed"
      });
    }
  });

  // Teacher Registration
  app.post("/api/auth/teacher/register", async (req, res) => {
    try {
      const { username, email, password, phone } = req.body;
      const teacherId = typeof req.body?.teacherId === "string" ? req.body.teacherId.trim().toUpperCase() : "";
      
      console.log("[TEACHER_REGISTER] Registration attempt for:", username, "with teacherId:", teacherId);
      
      // Validate required fields
      if (!username || !teacherId || !email || !password) {
        return res.status(400).json({ message: "Username, Teacher ID, email, and password are required" });
      }
      
      if (password.length < MIN_PASSWORD_LENGTH) {
        return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
      }
      
      // Check if username already exists
      const existingByUsername = await storage.getUserByUsername(username);
      if (existingByUsername) {
        console.log("[TEACHER_REGISTER] Username already taken:", username);
        return res.status(400).json({ message: "Username already taken" });
      }
      
      // Check if email already exists
      const existingByEmail = await storage.getUserByEmail(email);
      if (existingByEmail) {
        console.log("[TEACHER_REGISTER] Email already registered:", email);
        return res.status(400).json({ message: "Email already registered" });
      }
      
      // Find teacher by teacherId
      const teacher = await storage.getTeacherByTeacherId(teacherId);
      if (!teacher) {
        console.log("[TEACHER_REGISTER] Invalid Teacher ID:", teacherId);
        return res.status(400).json({ message: "Invalid Teacher ID. Please contact your administrator." });
      }
      
      // Check if teacher profile is already claimed
      if (teacher.isClaimed) {
        console.log("[TEACHER_REGISTER] Teacher profile already claimed:", teacherId);
        return res.status(400).json({ message: "This teacher profile has already been claimed." });
      }
      
      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);
      
      // Create user with teacher role - use direct insert since createUser is for students only
      const [user] = await db.insert(users).values({
        username,
        email,
        password: hashedPassword,
        phone: phone || null,
        role: "teacher",
        name: teacher.name, // Use teacher's name from profile
        studentId: `TEACHER_${Date.now()}`, // Unique ID for teacher accounts
        teacherProfileId: teacher.id,
        credibilityScore: 100,
        reputationScore: 0,
        accountStatus: "active",
      }).returning();
      
      // Claim the teacher profile
      await storage.claimTeacherProfile(teacher.id, user.id);
      
      console.log("[TEACHER_REGISTER] Teacher registered successfully:", user.id);
      
      // Set session
      await regenerateSession(req);
      req.session.userId = user.id;
      await claimOwnerIfAdmin(user);

      // Don't send password back
      const { password: _, ...userWithoutPassword } = user;
      
      res.json({ 
        message: "Teacher registration successful",
        user: userWithoutPassword 
      });
    } catch (error) {
      console.error("[TEACHER_REGISTER] Error:", error);
      res.status(500).json({ 
        message: "Teacher registration failed. Please try again.",
      });
    }
  });

  // Teacher Login
  app.post("/api/auth/teacher/login", async (req, res) => {
    try {
      const { username, password, rememberMe } = req.body;
      
      if (!username || !password) {
        return res.status(400).json({ message: "Username and password required" });
      }
      
      if (await storage.isAccountLocked(username)) {
        return res.status(429).json({ 
          message: "Account locked due to too many failed attempts. Please try again in 15 minutes." 
        });
      }
      
      const user = await storage.getUserByUsername(username);
      if (!user) {
        await storage.recordFailedLogin(username);
        return res.status(401).json({ message: "Invalid credentials" });
      }
      
      // Verify this is a teacher account
      if (user.role !== "teacher") {
        console.log("[TEACHER_AUTH] Not a teacher account:", username);
        return res.status(401).json({ message: "Invalid credentials. Please use the correct login portal for your account type." });
      }
      
      const passwordMatch = await bcrypt.compare(password, user.password);
      if (!passwordMatch) {
        await storage.recordFailedLogin(username);
        return res.status(401).json({ message: "Invalid credentials" });
      }
      
      await storage.clearFailedLoginAttempts(username);
      
      // Set session
      await regenerateSession(req);
      req.session.userId = user.id;
      await claimOwnerIfAdmin(user);

      // Handle remember me
      if (rememberMe) {
        const token = crypto.randomBytes(32).toString('hex');
        await storage.createRememberMeToken(user.id, token);
        
        // Set remember-me cookie (7 days)
        res.cookie('remember_token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
          sameSite: 'lax',
        });
      }
      
      const { password: _, ...userWithoutPassword } = user;
      
      res.json({ 
        message: "Login successful",
        user: userWithoutPassword 
      });
    } catch (error) {
      console.error("[TEACHER_AUTH] Error:", error);
      res.status(500).json({ message: "Login failed" });
    }
  });

  // Visitor guest access (session-only, no database user)
  app.post("/api/auth/visitor", async (req, res) => {
    try {
      // Create temporary visitor session data (no database user)
      req.session.isVisitor = true;
      req.session.visitorData = {
        username: "Guest Visitor",
        name: "Guest Visitor",
        role: "visitor",
      };
      
      res.json({ 
        message: "Visitor access granted",
        user: {
          username: "Guest Visitor",
          name: "Guest Visitor",
          role: "visitor",
        }
      });
    } catch (error) {
      console.error("Visitor access error:", error);
      res.status(500).json({ message: "Visitor access failed" });
    }
  });

  // Logout
  app.post("/api/auth/logout", async (req, res) => {
    try {
      // Delete remember-me token if it exists
      const rememberToken = req.cookies?.remember_token;
      if (rememberToken) {
        await storage.deleteRememberMeToken(rememberToken);
        res.clearCookie('remember_token');
      }

      req.session.destroy((err) => {
        if (err) {
          return res.status(500).json({ message: "Logout failed" });
        }
        res.json({ message: "Logged out successfully" });
      });
    } catch (error) {
      console.error("Logout error:", error);
      res.status(500).json({ message: "Logout failed" });
    }
  });

  // Request password reset (by email)
  app.post("/api/auth/forgot-password", async (req, res) => {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({ message: "Email address required" });
      }

      const user = await storage.getUserByEmail(email);

      if (!user) {
        // Security: Don't reveal whether email exists - always show success message
        return res.json({ 
          message: "If an account exists with this email, a password reset link will be sent.",
          emailSent: true
        });
      }

      const token = await storage.createPasswordResetToken(user.id);
      
      const { sendPasswordResetEmail } = await import("./email");
      console.log(`[PASSWORD_RESET] Attempting to send reset email to ${email} for user ${user.name}`);
      const emailSent = await sendPasswordResetEmail(email, token, user.name);
      
      if (emailSent) {
        // Email sent successfully - don't expose the token
        console.log(`[PASSWORD_RESET] Email successfully sent to ${email}`);
        res.json({ 
          message: "Password reset email sent! Check your inbox.",
          emailSent: true
        });
      } else {
        // Email failed to send - return error so user knows to try again
        console.error("[PASSWORD_RESET] Failed to send email to:", email);
        res.status(500).json({ 
          message: "Unable to send password reset email. Please try again later or contact support.",
          emailSent: false
        });
      }
    } catch (error) {
      console.error("Forgot password error:", error);
      res.status(500).json({ message: "Failed to process password reset request" });
    }
  });

  // Validate password reset token
  app.post("/api/auth/validate-reset-token", async (req, res) => {
    try {
      const { token } = req.body;

      if (!token) {
        return res.status(400).json({ message: "Token required" });
      }

      const user = await storage.validatePasswordResetToken(token);
      
      if (!user) {
        return res.status(400).json({ message: "Invalid or expired token" });
      }

      res.json({ 
        message: "Token valid",
        userId: user.id,
        username: user.username
      });
    } catch (error) {
      console.error("Validate token error:", error);
      res.status(500).json({ message: "Failed to validate token" });
    }
  });

  // Reset password with token
  app.post("/api/auth/reset-password", async (req, res) => {
    try {
      const { token, newPassword } = req.body;

      if (!token || !newPassword) {
        return res.status(400).json({ message: "Token and new password required" });
      }

      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
      }

      const success = await storage.resetPassword(token, newPassword);
      
      if (!success) {
        return res.status(400).json({ message: "Invalid or expired token" });
      }

      res.json({ message: "Password reset successfully" });
    } catch (error) {
      console.error("Reset password error:", error);
      res.status(500).json({ message: "Failed to reset password" });
    }
  });

  // Change own password (logged-in users)
  app.post("/api/auth/change-password", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body;
      if (typeof currentPassword !== "string" || typeof newPassword !== "string") {
        return res.status(400).json({ message: "Current and new password are required" });
      }
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
      }
      const user = await storage.getUser(req.session.userId!);
      if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
        return res.status(400).json({ message: "Current password is incorrect" });
      }
      await storage.updatePassword(user.id, newPassword);
      res.clearCookie("remember_token");
      res.json({ message: "Password changed successfully" });
    } catch (error) {
      console.error("Change password error:", error);
      res.status(500).json({ message: "Failed to change password" });
    }
  });

  // Owner changes the admin sign-up code
  app.put("/api/admin/settings/admin-code", requireOwner, async (req, res) => {
    try {
      const { code } = req.body;
      if (typeof code !== "string" || code.length < MIN_PASSWORD_LENGTH) {
        return res.status(400).json({ message: `Code must be at least ${MIN_PASSWORD_LENGTH} characters` });
      }
      await storage.setSetting("adminRegistrationCodeHash", await bcrypt.hash(code, 10));
      res.json({ message: "Admin sign-up code updated" });
    } catch (error) {
      console.error("Failed to update admin code:", error);
      res.status(500).json({ message: "Failed to update admin code" });
    }
  });

  // Get current user (from session)
  app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
      // Return visitor session data if visitor
      if (req.session.isVisitor && req.session.visitorData) {
        return res.json(req.session.visitorData);
      }

      const user = await storage.getUser(req.session.userId!);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password, ...userWithoutPassword } = user;
      const access = await staffAccessFor(req);
      res.json({
        ...userWithoutPassword,
        isOwner: access.isOwner,
        staffRole: access.staffRole,
        isPrincipal: access.isPrincipal,
        isTeacherAdmin: access.isTeacherAdmin,
        canEditSchedules: access.canEditSchedules,
        canManageTeacherScopes: access.canManageTeacherScopes,
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  // Search user by email (for admin handover)
  app.get("/api/users/search", requireAdmin, async (req, res) => {
    try {
      const { email } = req.query;
      
      if (!email || typeof email !== "string") {
        return res.status(400).json({ message: "Email query parameter required" });
      }
      
      const user = await storage.getUserByEmail(email);
      
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      // Return limited info
      res.json({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to search user" });
    }
  });

  // Get user by ID (public profile)
  app.get("/api/users/:userId", requireMember, async (req, res) => {
    try {
      const user = await storage.getUser(req.params.userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      // Only expose safe public fields
      const publicProfile = {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        grade: user.grade,
        className: user.className,
        avatarUrl: user.avatarUrl,
        bio: user.bio,
        credibilityScore: user.credibilityScore,
        reputationScore: user.reputationScore,
        accountStatus: user.accountStatus,
        isParliamentMember: user.isParliamentMember,
        createdAt: user.createdAt,
        // Hexagon tendency charts
        empathy: user.empathy,
        angerManagement: user.angerManagement,
        cooperation: user.cooperation,
        selfConfidence: user.selfConfidence,
        acceptingCriticism: user.acceptingCriticism,
        listening: user.listening,
        problemSolving: user.problemSolving,
        creativity: user.creativity,
        memoryFocus: user.memoryFocus,
        planningOrganization: user.planningOrganization,
        communicationExpression: user.communicationExpression,
        leadershipInitiative: user.leadershipInitiative,
        artisticCreative: user.artisticCreative,
        athleticPhysical: user.athleticPhysical,
        technicalTech: user.technicalTech,
        linguisticReading: user.linguisticReading,
        socialHumanitarian: user.socialHumanitarian,
        naturalEnvironmental: user.naturalEnvironmental,
        hobbies: user.hobbies,
      };
      
      res.json(publicProfile);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user profile" });
    }
  });

  // Update user profile (own profile only)
  app.patch("/api/users/:userId/profile", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const userId = req.params.userId;
      const currentUserId = req.session.userId!;
      
      if (userId !== currentUserId) {
        return res.status(403).json({ message: "You can only edit your own profile" });
      }
      
      // grade/className are assigned by admins only (see PATCH /api/admin/users/:userId/class)
      const { bio, avatarUrl } = req.body;
      
      // Moderate bio before updating
      if (bio && typeof bio === "string" && bio.trim()) {
        await requireModeration(bio);
      }
      
      const updated = await storage.updateUserProfile(userId, { bio, avatarUrl });
      
      if (!updated) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password, ...userWithoutPassword } = updated;
      res.json(userWithoutPassword);
    } catch (error) {
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      res.status(500).json({ message: "Failed to update profile" });
    }
  });

  // Update hexagon tendency charts (own profile only)
  app.patch("/api/users/:userId/hexagon", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const userId = req.params.userId;
      const currentUserId = req.session.userId!;
      
      if (userId !== currentUserId) {
        return res.status(403).json({ message: "You can only edit your own tendency charts" });
      }
      
      // Sanitize payload to prevent prototype pollution attacks
      // Create a clean object with only own properties (no inherited keys like __proto__)
      const sanitized = Object.create(null);
      for (const [key, value] of Object.entries(req.body)) {
        // Only copy own enumerable properties
        if (Object.prototype.hasOwnProperty.call(req.body, key)) {
          sanitized[key] = value;
        }
      }
      
      // Validate sanitized body using Zod schema to ensure integers 0-10
      const hexagonUpdateSchema = z.record(z.string(), z.number().int().min(0).max(10));
      const parseResult = hexagonUpdateSchema.safeParse(sanitized);
      
      if (!parseResult.success) {
        return res.status(400).json({ 
          message: "Invalid payload format. All values must be integers between 0 and 10.",
          errors: parseResult.error.errors
        });
      }
      
      const hexagonData = parseResult.data;
      
      // Define hexagon field groups
      const hexagonGroups = {
        social: new Set(["empathy", "angerManagement", "cooperation", "selfConfidence", "acceptingCriticism", "listening"]),
        skills: new Set(["problemSolving", "creativity", "memoryFocus", "planningOrganization", "communicationExpression", "leadershipInitiative"]),
        interests: new Set(["artisticCreative", "athleticPhysical", "technicalTech", "linguisticReading", "socialHumanitarian", "naturalEnvironmental"]),
      };
      
      const keys = Object.keys(hexagonData);
      
      // Validate that exactly 6 keys are present
      if (keys.length !== 6) {
        return res.status(400).json({ 
          message: `Invalid payload. Must update exactly 6 metrics for one hexagon. Received ${keys.length} keys.`
        });
      }
      
      // Determine which hexagon group these keys belong to
      // SECURITY: This prevents cross-hexagon contamination by ensuring all 6 keys
      // belong to the SAME hexagon group (not a mix from multiple groups)
      let detectedGroup: string | null = null;
      let canonicalKeys: Set<string> | null = null;
      for (const [groupName, groupKeys] of Object.entries(hexagonGroups)) {
        if (keys.every(k => groupKeys.has(k))) {
          detectedGroup = groupName;
          canonicalKeys = groupKeys;
          break;
        }
      }
      
      if (!detectedGroup || !canonicalKeys) {
        return res.status(400).json({ 
          message: "Invalid payload. All 6 metrics must belong to the same hexagon (social, skills, or interests)."
        });
      }
      
      // EXTRA SECURITY: Verify the 6 keys received are EXACTLY the 6 canonical keys
      // for this hexagon group (no missing keys, no extra keys)
      const receivedKeysSet = new Set(keys);
      const canonicalKeysArray = Array.from(canonicalKeys);
      
      if (!canonicalKeysArray.every(k => receivedKeysSet.has(k))) {
        return res.status(400).json({ 
          message: `Invalid payload. Must include all 6 metrics for ${detectedGroup} hexagon.`
        });
      }
      
      // hexagonData is already validated by Zod schema (integers 0-10)
      const updates: Record<string, number> = hexagonData;
      
      // Validate total points for the detected hexagon (must be exactly 33)
      const total = Object.values(updates).reduce((sum, v) => sum + v, 0);
      
      if (total !== 33) {
        return res.status(400).json({ 
          message: `Invalid point distribution. The ${detectedGroup} hexagon must have exactly 33 total points (received ${total}).`
        });
      }
      
      // All validations passed - update the hexagon
      const updated = await storage.updateUserProfile(userId, updates);
      
      if (!updated) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password, ...userWithoutPassword } = updated;
      res.json(userWithoutPassword);
    } catch (error) {
      console.error("Failed to update hexagon:", error);
      res.status(500).json({ message: "Failed to update tendency charts" });
    }
  });

  // Update user hobbies (own profile only)
  app.patch("/api/users/:userId/hobbies", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const userId = req.params.userId;
      const currentUserId = req.session.userId!;
      
      if (userId !== currentUserId) {
        return res.status(403).json({ message: "You can only edit your own hobbies" });
      }
      
      // Validate hobbies using Zod schema (allow empty array to delete all hobbies)
      const hobbiesSchema = z.object({
        hobbies: z.array(z.string().trim().min(1).max(50)).max(5)
      });
      
      const parseResult = hobbiesSchema.safeParse(req.body);
      
      if (!parseResult.success) {
        return res.status(400).json({ 
          message: "Invalid hobbies format. Must be an array of 1-5 strings, each 1-50 characters.",
          errors: parseResult.error.errors
        });
      }
      
      const { hobbies } = parseResult.data;
      
      // Update user hobbies
      const updated = await storage.updateUserProfile(userId, { hobbies });
      
      if (!updated) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password, ...userWithoutPassword } = updated;
      res.json(userWithoutPassword);
    } catch (error) {
      console.error("Failed to update hobbies:", error);
      res.status(500).json({ message: "Failed to update hobbies" });
    }
  });

  // ==================== ADMIN STUDENT ID MANAGEMENT ====================
  
  // Generate new student ID (admin only)
  // Admin provides username, grade, className → system generates random studentId
  app.post("/api/admin/student-ids", requireAdmin, async (req, res) => {
    try {
      const validatedData = insertAdminStudentIdSchema.parse({
        username: req.body.username,
        grade: req.body.grade,
        className: req.body.className,
        createdByAdminId: req.session.userId!,
      });
      
      const record = await storage.createStudentId(
        validatedData.username,
        validatedData.grade,
        validatedData.className,
        req.session.userId!,
        req.body.isParliamentMember === true,
      );
      
      res.json({ 
        message: "Student ID created successfully",
        studentId: record 
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      console.error("Failed to create student ID:", error);
      res.status(400).json({ message: error instanceof Error ? error.message : "Failed to create student ID" });
    }
  });

  // Get all student IDs (admin only)
  app.get("/api/admin/student-ids", requireAdmin, async (req, res) => {
    try {
      const studentIds = await storage.getAllStudentIds();
      res.json(studentIds);
    } catch (error) {
      console.error("Failed to fetch student IDs:", error);
      res.status(500).json({ message: "Failed to fetch student IDs" });
    }
  });

  // Get all assigned students (admin only)
  app.get("/api/admin/students", requireAdmin, async (req, res) => {
    try {
      const students = await storage.getAssignedStudents();
      res.json(students.map(({ password, ...student }) => student));
    } catch (error) {
      console.error("Failed to fetch assigned students:", error);
      res.status(500).json({ message: "Failed to fetch assigned students" });
    }
  });

  // Delete student ID (admin only, only unassigned IDs)
  app.delete("/api/admin/student-ids/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      
      const success = await storage.deleteStudentId(id);
      
      if (!success) {
        return res.status(400).json({ 
          message: "Cannot delete student ID. It may be already assigned or not found." 
        });
      }
      
      res.json({ message: "Student ID deleted successfully" });
    } catch (error) {
      console.error("Failed to delete student ID:", error);
      res.status(500).json({ message: "Failed to delete student ID" });
    }
  });

  // Delete student account (admin only) - deletes all related data and the user
  app.delete("/api/admin/student/:userId", requireAdmin, async (req, res) => {
    try {
      const { userId } = req.params;
      
      // Prevent admin from deleting themselves
      if (userId === req.session.userId) {
        return res.status(400).json({ 
          message: "Cannot delete your own admin account" 
        });
      }
      
      // Verify the user exists and is a student (not an admin)
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      if (user.role === "admin") {
        return res.status(400).json({ 
          message: "Cannot delete admin accounts using this endpoint" 
        });
      }
      
      const success = await storage.deleteStudentAccount(userId);
      
      if (!success) {
        return res.status(500).json({ 
          message: "Failed to delete student account" 
        });
      }
      
      res.json({ message: "Student account deleted successfully" });
    } catch (error) {
      console.error("Failed to delete student account:", error);
      res.status(500).json({ message: "Failed to delete student account" });
    }
  });

  // Delete teacher account (admin only) - deletes all related data
  app.delete("/api/admin/teacher/:teacherId", requireAdmin, async (req, res) => {
    try {
      const { teacherId } = req.params;
      
      const success = await storage.deleteTeacherAccount(teacherId);
      
      if (!success) {
        return res.status(500).json({ 
          message: "Failed to delete teacher account" 
        });
      }
      
      res.json({ message: "Teacher account deleted successfully" });
    } catch (error) {
      console.error("Failed to delete teacher account:", error);
      res.status(500).json({ message: "Failed to delete teacher account" });
    }
  });

  // ==================== SETTINGS / SUPPORT ====================
  
  // Get donation URL (public - anyone can check if donation URL is configured)
  app.get("/api/settings/donation-url", async (req, res) => {
    try {
      const setting = await storage.getSetting("donationUrl");
      res.json({ 
        url: setting?.value || null 
      });
    } catch (error) {
      console.error("Failed to get donation URL:", error);
      res.status(500).json({ message: "Failed to get donation URL" });
    }
  });
  
  // Set donation URL (admin only)
  app.put("/api/admin/settings/donation-url", requireAdmin, async (req, res) => {
    try {
      const { url } = req.body;
      
      if (!url || typeof url !== "string") {
        return res.status(400).json({ message: "Invalid donation URL" });
      }
      
      // Basic URL validation
      try {
        new URL(url);
      } catch {
        return res.status(400).json({ message: "Invalid URL format" });
      }
      
      await storage.setSetting("donationUrl", url);
      res.json({ 
        message: "Donation URL updated successfully",
        url 
      });
    } catch (error) {
      console.error("Failed to set donation URL:", error);
      res.status(500).json({ message: "Failed to set donation URL" });
    }
  });

  // ==================== ACCESS CODE / DIGITAL KEY SYSTEM ====================
  
  // Verify and unlock scope (uses authenticated user from session)
  app.post("/api/keys/unlock", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const { scopeId, accessCode } = req.body;
      const userId = req.session.userId!; // From authenticated session
      
      if (!scopeId || !accessCode) {
        return res.status(400).json({ message: "Missing required fields" });
      }
      
      const result = await storage.verifyAndUnlockScope(userId, scopeId, accessCode);
      
      if (!result.success) {
        return res.status(400).json({ message: result.message });
      }
      
      res.json(result);
    } catch (error) {
      res.status(500).json({ message: "Failed to verify access code" });
    }
  });
  
  // Get user's digital keys (authenticated user only)
  app.get("/api/keys", requireAuth, async (req, res) => {
    try {
      if (!req.session.userId) return res.json([]); // visitors hold no keys
      const keys = await storage.getUserDigitalKeys(req.session.userId);
      res.json(keys);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch digital keys" });
    }
  });
  
  // Check if authenticated user has access to scope
  app.get("/api/keys/check/:scopeId", requireAuth, async (req, res) => {
    try {
      const hasAccess = await canAccessScope(req, req.params.scopeId); // also handles visitors
      res.json({ hasAccess });
    } catch (error) {
      res.status(500).json({ message: "Failed to check access" });
    }
  });

  // ==================== ADMIN HANDOVER PROTOCOL ====================
  
  // Transfer admin privileges (requires current user to be admin)
  app.post("/api/admin/handover", requireOwner, async (req, res) => {
    try {
      const { successorId, notes } = req.body;
      const currentAdminId = req.session.userId!; // Authenticated admin
      
      if (!successorId) {
        return res.status(400).json({ message: "Successor ID required" });
      }
      
      const result = await storage.transferAdminPrivileges(currentAdminId, successorId, notes);

      if (!result.success) {
        return res.status(400).json({ message: result.message });
      }

      // Ownership moves with the handover
      await storage.setOwner(successorId);

      res.json(result);
    } catch (error) {
      res.status(500).json({ message: "Failed to transfer admin privileges" });
    }
  });
  
  // Get succession history (admin only)
  app.get("/api/admin/succession-history", requireAdmin, async (req, res) => {
    try {
      const history = await storage.getAdminSuccessionHistory();
      res.json(history);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch succession history" });
    }
  });

  // Promote user to admin (requires current user to be admin)
  app.post("/api/admin/promote", requireOwner, async (req, res) => {
    try {
      const { userId } = req.body;
      const currentAdminId = req.session.userId!;
      
      if (!userId) {
        return res.status(400).json({ message: "User ID required" });
      }
      
      const result = await storage.promoteUserToAdmin(currentAdminId, userId);
      
      if (!result.success) {
        return res.status(400).json({ message: result.message });
      }
      
      res.json(result);
    } catch (error) {
      console.error("Failed to promote user to admin:", error);
      res.status(500).json({ message: "Failed to promote user to admin" });
    }
  });

  // Demote an admin back to student (owner only; the owner cannot be demoted)
  app.post("/api/admin/demote", requireOwner, async (req, res) => {
    try {
      const { userId } = req.body;
      if (!userId || userId === req.session.userId) {
        return res.status(400).json({ message: "Choose another admin to demote" });
      }
      const demoted = await storage.demoteAdmin(userId);
      if (!demoted) {
        return res.status(404).json({ message: "Admin not found" });
      }
      res.json({ message: `${demoted.name} is now a student` });
    } catch (error) {
      console.error("Failed to demote admin:", error);
      res.status(500).json({ message: "Failed to demote admin" });
    }
  });

  // List admin accounts (admin only)
  app.get("/api/admin/admins", requireAdmin, async (req, res) => {
    try {
      const [admins, ownerId] = await Promise.all([storage.getAdmins(), storage.getOwnerId()]);
      res.json(admins.map((admin) => ({
        ...toPublicUser(admin),
        email: admin.email,
        isSpecialAdmin: admin.isSpecialAdmin,
        isOwner: admin.id === ownerId,
      })));
    } catch (error) {
      console.error("Failed to fetch admins:", error);
      res.status(500).json({ message: "Failed to fetch admins" });
    }
  });

  // Change the grade/class of an admin or student (admin only).
  // Admins may be unassigned (null); students always need a class.
  app.patch("/api/admin/users/:userId/class", requireAdmin, async (req, res) => {
    try {
      const classSchema = z.object({
        grade: z.number().int().min(1).max(6).nullable(),
        className: z.string().trim().toUpperCase().regex(/^[A-E]$/, "Class must be a letter A-E").nullable(),
      }).refine((v) => (v.grade === null) === (v.className === null), {
        message: "Grade and class must be set together",
      });
      const parsed = classSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid class", errors: parsed.error.errors });
      }
      const { grade, className } = parsed.data;

      const target = await storage.getUser(req.params.userId);
      if (!target) {
        return res.status(404).json({ message: "User not found" });
      }
      if (target.role !== "admin" && target.role !== "student") {
        return res.status(400).json({ message: "Only admin and student classes can be changed" });
      }
      if (target.role === "admin" && target.id !== req.session.userId && !(await isOwnerSession(req))) {
        return res.status(403).json({ message: "Only the owner can change another admin's class" });
      }
      if (target.role === "student" && grade === null) {
        return res.status(400).json({ message: "Students must belong to a class" });
      }

      const updated = await storage.updateUserClass(target.id, grade, className);
      res.json(updated ? toPublicUser(updated) : null);
    } catch (error) {
      console.error("Failed to change user class:", error);
      res.status(500).json({ message: "Failed to change class" });
    }
  });

  // ==================== STUDENT PARLIAMENT ====================

  // Give or remove the Student Parliament tag (any student, including admins who are students)
  app.patch("/api/admin/users/:userId/parliament", requireAdmin, async (req, res) => {
    try {
      const parsed = z.object({ isParliamentMember: z.boolean() }).safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "isParliamentMember must be true or false" });
      }
      const target = await storage.getUser(req.params.userId);
      if (!target) {
        return res.status(404).json({ message: "User not found" });
      }
      if (target.role !== "student" && target.role !== "admin") {
        return res.status(400).json({ message: "Only students can be Student Parliament members" });
      }
      const updated = await storage.setParliamentMember(target.id, parsed.data.isParliamentMember);
      res.json(updated ? toPublicUser(updated) : null);
    } catch (error) {
      console.error("Failed to update parliament membership:", error);
      res.status(500).json({ message: "Failed to update Student Parliament membership" });
    }
  });

  // ==================== COMPLAINTS & SITE MODE ====================
  registerComplaintRoutes(app, { requireAdmin, requireOwner });
  registerFormRoutes(app, { requireAuth, requireNonVisitor });

  // ==================== CREDIBILITY & REPUTATION ENGINE ====================
  
  // Calculate authenticated user's reputation
  app.post("/api/reputation/calculate", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const reputation = await storage.calculateUserReputation(req.session.userId!);
      res.json({ reputation });
    } catch (error) {
      res.status(500).json({ message: "Failed to calculate reputation" });
    }
  });
  
  // Update user credibility (admin only)
  app.patch("/api/users/:userId/credibility", requireAdmin, async (req, res) => {
    try {
      const { credibilityScore } = req.body;
      
      if (typeof credibilityScore !== "number") {
        return res.status(400).json({ message: "Invalid credibility score" });
      }
      
      const user = await storage.updateUserCredibility(req.params.userId, credibilityScore);
      
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password, ...userWithoutPassword } = user;
      res.json(userWithoutPassword);
    } catch (error) {
      res.status(500).json({ message: "Failed to update credibility" });
    }
  });

  // Delete user account (admin only)
  app.delete("/api/users/:userId", requireAdmin, async (req, res) => {
    try {
      const userId = req.params.userId;
      const currentAdmin = await storage.getUser(req.session.userId!);
      
      // Prevent admins from deleting themselves
      if (currentAdmin?.id === userId) {
        return res.status(400).json({ message: "You cannot delete your own account" });
      }

      const target = await storage.getUser(userId);
      if (target?.role === "admin") {
        if (userId === (await storage.getOwnerId())) {
          return res.status(403).json({ message: "The owner account cannot be deleted" });
        }
        if (!(await isOwnerSession(req))) {
          return res.status(403).json({ message: "Only the owner can delete admin accounts" });
        }
      }
      
      const success = await storage.deleteUser(userId);
      
      if (!success) {
        return res.status(404).json({ message: "User not found or already deleted" });
      }
      
      res.json({ message: "User account deleted successfully" });
    } catch (error) {
      console.error("Failed to delete user:", error);
      res.status(500).json({ message: "Failed to delete user account" });
    }
  });
  
  // Get user stats (public - for profile cards)
  app.get("/api/users/:userId/stats", requireMember, async (req, res) => {
    try {
      const user = await storage.getUser(req.params.userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      // Return only public stats (hide private info like phone, transport)
      res.json({
        name: user.name,
        role: user.role,
        credibilityScore: user.credibilityScore,
        reputationScore: user.reputationScore,
        accountStatus: user.accountStatus,
        avatarUrl: user.avatarUrl,
        bio: user.bio,
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user stats" });
    }
  });

  // Get students by class
  app.get("/api/classes/:grade/:className/students", requireMember, async (req, res) => {
    try {
      const { grade, className } = req.params;
      const gradeNum = parseInt(grade);
      
      if (isNaN(gradeNum) || gradeNum < 1 || gradeNum > 6) {
        return res.status(400).json({ message: "Invalid grade (must be 1-6)" });
      }
      
      if (!className || className.length !== 1 || !/[A-E]/i.test(className)) {
        return res.status(400).json({ message: "Invalid class name (must be A-E)" });
      }
      
      const students = await storage.getStudentsByClass(gradeNum, className.toUpperCase());
      
      // Only the public fields (never student IDs, email, phone or private details)
      res.json(students.map(toPublicUser));
    } catch (error) {
      console.error("Failed to fetch students by class:", error);
      res.status(500).json({ message: "Failed to fetch students" });
    }
  });

  // ==================== SCOPES ====================
  
  // Get all scopes
  app.get("/api/scopes", requireAuth, async (req, res) => {
    try {
      const scopes = await storage.getAllScopes();
      // Access codes are secrets: only admins may see them
      if (await isAdminSession(req)) {
        return res.json(scopes);
      }
      res.json(scopes.map(({ accessCode, ...scope }) => scope));
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch scopes" });
    }
  });
  
  // Get single scope
  app.get("/api/scopes/:id", requireAuth, async (req, res) => {
    try {
      const scope = await storage.getScope(req.params.id);
      if (!scope) {
        return res.status(404).json({ message: "Scope not found" });
      }
      if (await isAdminSession(req)) {
        return res.json(scope);
      }
      const { accessCode, ...publicScope } = scope;
      res.json(publicScope);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch scope" });
    }
  });
  
  // Create scope (admin only)
  app.post("/api/scopes", requireAdmin, async (req, res) => {
    try {
      // Additional validation
      const { type, gradeNumber, sectionName, accessCode, name } = req.body;

      // Public scopes don't need access codes, but other scopes do
      if (type !== "public") {
        // Validate access code format (alphanumeric, no spaces)
        if (!accessCode || !/^[A-Za-z0-9]+$/.test(accessCode)) {
          return res.status(400).json({ message: "Access code must be alphanumeric with no spaces" });
        }
      }

      // Validate based on scope type
      if (type === "public") {
        // Public scope is always allowed and doesn't require additional validation
        // Check if public scope already exists
        const allScopes = await storage.getAllScopes();
        const existingPublic = allScopes.find(s => s.type === "public");
        if (existingPublic) {
          return res.status(400).json({ message: "Public square scope already exists" });
        }
      } else if (type === "grade") {
        if (!gradeNumber || typeof gradeNumber !== "number" || gradeNumber < 1 || gradeNumber > 6) {
          return res.status(400).json({ message: "Grade number must be a number between 1 and 6" });
        }
        
        // Check if grade scope already exists
        const allScopes = await storage.getAllScopes();
        const existingGrade = allScopes.find(s => s.type === "grade" && s.gradeNumber === gradeNumber);
        if (existingGrade) {
          return res.status(400).json({ message: `Grade ${gradeNumber} scope already exists` });
        }
      } else if (type === "section") {
        if (!sectionName || typeof sectionName !== "string" || !sectionName.trim()) {
          return res.status(400).json({ message: "Section name is required for class scopes" });
        }
        // Validate section name format (e.g., "1-A", "2-B")
        if (!/^\d+-[A-E]$/.test(sectionName)) {
          return res.status(400).json({ message: "Section name must be in format: grade-section (e.g., 1-A, 2-B)" });
        }
        
        // Extract grade number from section name and verify parent grade exists
        const sectionGrade = parseInt(sectionName.split('-')[0]);
        const allScopes = await storage.getAllScopes();
        const parentGrade = allScopes.find(s => s.type === "grade" && s.gradeNumber === sectionGrade);
        if (!parentGrade) {
          return res.status(400).json({ message: `Parent grade scope (Grade ${sectionGrade}) must exist before creating class sections` });
        }
        
        // Check if section already exists
        const existingSection = allScopes.find(s => s.type === "section" && s.sectionName === sectionName);
        if (existingSection) {
          return res.status(400).json({ message: `Class section ${sectionName} already exists` });
        }
      }

      const scopeData = insertScopeSchema.parse(req.body);
      const scope = await storage.createScope(scopeData);
      res.json(scope);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create scope" });
    }
  });

  // Delete scope (admin only)
  app.delete("/api/scopes/:id", requireAdmin, async (req, res) => {
    try {
      const deleted = await storage.deleteScope(req.params.id);
      if (!deleted) {
        return res.status(404).json({ message: "Scope not found" });
      }
      res.json({ message: "Scope deleted successfully" });
    } catch (error) {
      if (error instanceof Error) {
        // Return specific error message from storage layer
        return res.status(400).json({ message: error.message });
      }
      res.status(500).json({ message: "Failed to delete scope" });
    }
  });

  // ==================== POSTS ====================
  
  // Create post (uses authenticated user) with optional file upload
  app.post("/api/posts", requireAuth, requireNonVisitor, uploadSingle('media'), async (req, res) => {
    try {
      // Moderate content before saving (only if content is provided)
      if (req.body.content?.trim()) {
        await requireModeration(req.body.content);
      }
      
      // Check if author is a teacher for special post styling
      const user = await storage.getUser(req.session.userId!);
      const isTeacherPost = user?.role === 'teacher';
      
      // Prepare post data with media if uploaded
      const postData = insertPostSchema.parse({
        ...req.body,
        authorId: req.session.userId!, // Use authenticated user
        mediaUrl: req.file ? `/uploads/${req.file.filename}` : undefined,
        mediaType: req.file ? getMediaType(req.file.mimetype) : undefined,
        isTeacherPost,
      });
      
      // If posting to a restricted scope, verify user has access
      if (postData.scopeId) {
        const hasAccess = await storage.hasAccessToScope(req.session.userId!, postData.scopeId);
        if (!hasAccess) {
          return res.status(403).json({ message: "You don't have access to post in this scope. Please enter the access code first." });
        }
      }
      
      const post = await storage.createPost(postData);
      res.json(post);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      if (error instanceof Error) {
        // Handle moderation errors
        if (error.message.includes("community guidelines")) {
          return res.status(400).json({ message: error.message });
        }
      }
      res.status(500).json({ message: "Failed to create post" });
    }
  });
  
  // Get posts (by scope or public square)
  app.get("/api/posts", requireAuth, async (req, res) => {
    try {
      const rawScopeId = req.query.scopeId as string | undefined;
      const scopeId = !rawScopeId || rawScopeId === "null" ? null : rawScopeId;
      if (!(await canAccessScope(req, scopeId))) {
        return res.status(403).json({ message: "You don't have access to this scope. Please enter the access code first." });
      }
      // Optional paging: ?limit=20&offset=40&sort=newest|oldest|mostLiked|highestCredibility
      const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 0, 0), 100) || undefined;
      const offset = Math.max(parseInt(req.query.offset as string) || 0, 0) || undefined;
      const sortParam = req.query.sort as string | undefined;
      const sort = (["newest", "oldest", "mostLiked", "highestCredibility"] as const).find((option) => option === sortParam);
      const posts = await storage.getPosts(scopeId, req.session.userId, { limit, offset, sort });
      res.json(posts);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch posts" });
    }
  });
  
  // Edit post (author only)
  app.patch("/api/posts/:id", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const postId = req.params.id;
      const userId = req.session.userId!;
      const { content } = req.body;
      
      if (!content || typeof content !== "string") {
        return res.status(400).json({ message: "Content is required" });
      }
      
      // Verify user is the post author
      const post = await storage.getPost(postId);
      if (!post) {
        return res.status(404).json({ message: "Post not found" });
      }
      
      if (post.authorId !== userId) {
        return res.status(403).json({ message: "You can only edit your own posts" });
      }
      
      // Moderate content before updating
      if (content.trim()) {
        await requireModeration(content);
      }
      
      const updated = await storage.updatePost(postId, content);
      res.json(updated);
    } catch (error) {
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      res.status(500).json({ message: "Failed to update post" });
    }
  });
  
  // Update post credibility (admin only)
  app.patch("/api/posts/:id/credibility", requireAdmin, async (req, res) => {
    try {
      const { credibilityRating } = req.body;
      
      if (typeof credibilityRating !== "number") {
        return res.status(400).json({ message: "Invalid credibility rating" });
      }
      
      const post = await storage.updatePostCredibility(req.params.id, credibilityRating);
      
      if (!post) {
        return res.status(404).json({ message: "Post not found" });
      }
      
      res.json(post);
    } catch (error) {
      res.status(500).json({ message: "Failed to update post credibility" });
    }
  });

  // Delete post (author or admin)
  app.delete("/api/posts/:id", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const postId = req.params.id;
      
      const post = await storage.getPost(postId);
      if (!post) {
        return res.status(404).json({ message: "Post not found" });
      }
      
      if (post.authorId !== req.session.userId && !(await isAdminSession(req))) {
        return res.status(403).json({ message: "Only the author or an admin can delete this post" });
      }
      
      const success = await storage.deletePost(postId);
      
      if (!success) {
        return res.status(500).json({ message: "Failed to delete post" });
      }
      await deleteUploadedFile(post.mediaUrl);
      
      res.json({ message: "Post deleted successfully" });
    } catch (error) {
      console.error("Failed to delete post:", error);
      res.status(500).json({ message: "Failed to delete post" });
    }
  });

  // Like a post (toggle)
  app.post("/api/posts/:id/like", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const postId = req.params.id;
      const userId = req.session.userId!;
      if (!(await canAccessPost(req, postId))) {
        return res.status(404).json({ message: "Post not found" });
      }
      
      // Check if user already liked this post
      const existingReaction = await storage.getUserPostReaction(postId, userId);
      
      if (existingReaction) {
        // Unlike - delete reaction
        await storage.deletePostReaction(postId, userId);
        res.json({ liked: false, message: "Post unliked" });
      } else {
        // Like - create reaction
        await storage.createPostReaction(postId, userId);
        res.json({ liked: true, message: "Post liked" });
      }
    } catch (error) {
      res.status(500).json({ message: "Failed to toggle like" });
    }
  });

  // Get user's like status for a post
  app.get("/api/posts/:id/like-status", requireAuth, async (req, res) => {
    try {
      const postId = req.params.id;
      const userId = req.session.userId;
      if (!userId) return res.json({ liked: false }); // visitors
      
      const reaction = await storage.getUserPostReaction(postId, userId);
      res.json({ liked: !!reaction });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch like status" });
    }
  });

  // Students no longer rate each other's posts. The old ratings stay in the database but
  // are not used, and this address now refuses new ones.
  app.post("/api/posts/:id/rate-accuracy", (_req, res) => {
    res.status(410).json({ message: "Rating other people's posts has been removed." });
  });

  // ==================== EVENTS ====================
  
  // Create event
  app.post("/api/events", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      // Moderate event description before saving (only if description is provided)
      if (req.body.description?.trim()) {
        await requireModeration(req.body.description);
      }
      
      // Parse dates from ISO strings to Date objects
      const eventPayload = {
        ...req.body,
        createdById: req.session.userId!,
        startTime: new Date(req.body.startTime),
        endTime: req.body.endTime ? new Date(req.body.endTime) : undefined,
      };
      
      const eventData = insertEventSchema.parse(eventPayload);
      
      // If creating event in a restricted scope, verify user has access
      if (eventData.scopeId) {
        const hasAccess = await storage.hasAccessToScope(req.session.userId!, eventData.scopeId);
        if (!hasAccess) {
          return res.status(403).json({ message: "You don't have access to create events in this scope. Please enter the access code first." });
        }
      }
      
      const event = await storage.createEvent(eventData);
      res.status(201).json(event);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Failed to create event:", error);
      res.status(500).json({ message: "Failed to create event" });
    }
  });
  
  // Get events
  app.get("/api/events", requireAuth, async (req, res) => {
    try {
      const scopeId = req.query.scopeId as string | undefined;
      if (!(await canAccessScope(req, scopeId))) {
        return res.status(403).json({ message: "You don't have access to this scope. Please enter the access code first." });
      }
      const events = await storage.getEvents(scopeId, req.session.userId);
      res.json(events);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch events" });
    }
  });

  // Get single event by ID
  app.get("/api/events/:id", requireAuth, async (req, res) => {
    try {
      const base = await storage.getEvent(req.params.id);
      if (!base || !(await canAccessScope(req, base.scopeId))) {
        return res.status(404).json({ message: "Event not found" });
      }
      const [event] = (await storage.getEvents(base.scopeId ?? undefined, req.session.userId))
        .filter(e => e.id === base.id);
      if (!event) {
        return res.status(404).json({ message: "Event not found" });
      }
      res.json(event);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch event" });
    }
  });

  // Update event (only by creator)
  app.patch("/api/events/:id", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const eventId = req.params.id;
      const userId = req.session.userId!;
      
      // Get the event to check ownership
      const event = await storage.getEvent(eventId);
      if (!event) {
        return res.status(404).json({ message: "Event not found" });
      }
      
      // Only the creator can edit the event
      if (event.createdById !== userId) {
        return res.status(403).json({ message: "Only the event creator can edit this event" });
      }
      
      // Moderate description if changed
      if (req.body.description?.trim()) {
        await requireModeration(req.body.description);
      }
      
      // Only allow editing content fields (never owner or scope)
      const { title, description, eventType, location, imageUrl, startTime, endTime } = req.body;
      const updates: any = {};
      if (title !== undefined) updates.title = title;
      if (description !== undefined) updates.description = description;
      if (eventType === "curricular" || eventType === "extracurricular") updates.eventType = eventType;
      if (location !== undefined) updates.location = location;
      if (imageUrl !== undefined) updates.imageUrl = imageUrl;
      if (startTime) updates.startTime = new Date(startTime);
      if (endTime) updates.endTime = new Date(endTime);
      
      const updated = await storage.updateEvent(eventId, updates);
      res.json(updated);
    } catch (error) {
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Failed to update event:", error);
      res.status(500).json({ message: "Failed to update event" });
    }
  });

  // Delete event (by creator or admin)
  app.delete("/api/events/:id", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const eventId = req.params.id;
      const userId = req.session.userId!;
      
      // Get the event to check ownership
      const event = await storage.getEvent(eventId);
      if (!event) {
        return res.status(404).json({ message: "Event not found" });
      }
      
      // Get user to check if admin
      const user = await storage.getUser(userId);
      
      // Only the creator or an admin can delete the event
      if (event.createdById !== userId && user?.role !== "admin") {
        return res.status(403).json({ message: "Only the event creator or an admin can delete this event" });
      }
      
      const deleted = await storage.deleteEvent(eventId);
      if (deleted) {
        res.json({ message: "Event deleted successfully" });
      } else {
        res.status(500).json({ message: "Failed to delete event" });
      }
    } catch (error) {
      console.error("Failed to delete event:", error);
      res.status(500).json({ message: "Failed to delete event" });
    }
  });
  
  // RSVP to event
  app.post("/api/events/:id/rsvp", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      if (!(await canAccessEvent(req, req.params.id))) {
        return res.status(404).json({ message: "Event not found" });
      }
      const rsvp = await storage.rsvpToEvent(req.params.id, req.session.userId!);
      res.json(rsvp);
    } catch (error) {
      res.status(500).json({ message: "Failed to RSVP to event" });
    }
  });
  
  // Get event RSVPs
  app.get("/api/events/:id/rsvps", requireAuth, async (req, res) => {
    try {
      if (!(await canAccessEvent(req, req.params.id))) {
        return res.status(404).json({ message: "Event not found" });
      }
      const rsvps = await storage.getEventRsvps(req.params.id);
      res.json(rsvps);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch RSVPs" });
    }
  });

  // Get current user's RSVPs
  app.get("/api/rsvps", requireAuth, async (req, res) => {
    try {
      if (!req.session.userId) return res.json([]); // visitors have no RSVPs
      const rsvps = await storage.getUserRsvps(req.session.userId);
      res.json(rsvps);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user RSVPs" });
    }
  });

  app.get("/api/events/:id/attendees", requireAuth, async (req, res) => {
    try {
      if (!(await canAccessEvent(req, req.params.id))) {
        return res.status(404).json({ message: "Event not found" });
      }
      const attendees = await storage.getEventAttendees(req.params.id);
      res.json(attendees.map(toPublicUser));
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch event attendees" });
    }
  });

  // ==================== SCHEDULES ====================
  
  // Create schedule entry (requires section key)
  app.post("/api/schedules", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const scheduleData = insertScheduleSchema.parse(req.body);
      
      if (!(await staffAccessFor(req)).canEditSchedules) {
        return res.status(403).json({ message: SCHEDULE_EDITORS_ONLY });
      }
      
      const schedule = await storage.createSchedule(scheduleData);
      res.json(schedule);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create schedule" });
    }
  });
  
  // Get schedules for a scope
  app.get("/api/schedules/:scopeId", requireMember, async (req, res) => {
    try {
      const schedules = await storage.getSchedules(req.params.scopeId);
      res.json(schedules);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch schedules" });
    }
  });
  
  // Update schedule entry (requires section key)
  app.patch("/api/schedules/:id", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const { teacherName, subject, scopeId } = req.body;
      
      if (!teacherName || !subject || !scopeId) {
        return res.status(400).json({ message: "Teacher name, subject, and scope ID required" });
      }
      
      if (!(await staffAccessFor(req)).canEditSchedules) {
        return res.status(403).json({ message: SCHEDULE_EDITORS_ONLY });
      }
      
      const schedule = await storage.updateSchedule(req.params.id, scopeId, teacherName, subject);
      
      if (!schedule) {
        return res.status(404).json({ message: "Schedule not found" });
      }
      
      res.json(schedule);
    } catch (error) {
      res.status(500).json({ message: "Failed to update schedule" });
    }
  });

  // Bulk update schedules for a scope (requires section key or admin)
  app.patch("/api/schedules/:scopeId/bulk", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const { scopeId } = req.params;
      const { updates } = req.body;

      if (!Array.isArray(updates)) {
        return res.status(400).json({ message: "Updates must be an array" });
      }

      if (!(await staffAccessFor(req)).canEditSchedules) {
        return res.status(403).json({ message: SCHEDULE_EDITORS_ONLY });
      }

      await storage.bulkUpdateSchedules(scopeId, updates);
      res.json({ message: "Schedules updated successfully" });
    } catch (error) {
      res.status(500).json({ message: "Failed to update schedules" });
    }
  });

  // ==================== TEACHERS ====================
  
  // Create teacher profile (admin only)
  app.post("/api/teachers", requireAdmin, async (req, res) => {
    try {
      console.log("[TEACHER CREATE] Received body:", JSON.stringify(req.body));
      const teacherData = insertTeacherSchema.parse(req.body);
      
      // Auto-generate teacherId for teacher registration (like student IDs)
      const teacherId = `T${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      console.log("[TEACHER CREATE] Generated teacherId:", teacherId);

      // Only the owner gives the teacher admin / principal roles
      const { isOwner } = await staffAccessFor(req);
      const requestedRole = isOwner && isStaffRole(req.body?.staffRole) ? req.body.staffRole : "teacher";
      const staffFields = {
        staffRole: requestedRole,
        // Teacher admins are hidden from students' Teachers list unless the owner says otherwise
        isHidden: isOwner && typeof req.body?.isHidden === "boolean" ? req.body.isHidden : requestedRole === "teacher_admin",
      };
      
      const teacher = await storage.createTeacher({
        ...teacherData,
        ...staffFields,
        teacherId,
        isClaimed: false,
        claimedByUserId: null,
        userId: null,
      });
      console.log("[TEACHER CREATE] Success:", teacher.id, "teacherId:", teacherId);
      res.json(teacher);
    } catch (error) {
      if (error instanceof z.ZodError) {
        console.error("[TEACHER CREATE] Validation error:", error.errors);
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      console.error("[TEACHER CREATE] Database error:", error instanceof Error ? error.message : String(error));
      console.error("[TEACHER CREATE] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      // Admin-only route: show the reason so the admin can report it
      res.status(500).json({ message: `Failed to create teacher: ${errorMsg}` });
    }
  });
  
  // Get all teachers
  app.get("/api/teachers", requireAuth, async (req, res) => {
    try {
      const all = sortStaffFirst(await storage.getTeachers());
      const access = await staffAccessFor(req);
      if (access.isItAdmin) {
        return res.json(all);
      }
      // Teacher admins and the principal see everyone (to set scopes); others don't see hidden staff
      const visible = access.isTeacherAdmin ? all : all.filter((t) => !t.isHidden);
      res.json(visible.map(toPublicTeacher));
    } catch (error) {
      console.error("[TEACHER GET] Error:", error instanceof Error ? error.message : String(error));
      console.error("[TEACHER GET] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to fetch teachers" });
    }
  });
  
  // Get single teacher with reviews and average rating
  app.get("/api/teachers/:id", requireAuth, async (req, res) => {
    try {
      const result = await storage.getTeacherWithReviews(req.params.id);
      if (!result) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      if (await isAdminSession(req)) {
        return res.json(result);
      }
      res.json({ ...result, teacher: toPublicTeacher(result.teacher) });
    } catch (error) {
      console.error("[TEACHER GET BY ID] Error:", error instanceof Error ? error.message : String(error));
      console.error("[TEACHER GET BY ID] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to fetch teacher" });
    }
  });

  // Update teacher (admin only) - Cannot edit if profile is claimed
  app.patch("/api/teachers/:id", requireAuth, async (req, res) => {
    try {
      console.log("[TEACHER UPDATE] Updating teacher:", req.params.id);

      const access = await staffAccessFor(req);
      if (!access.canManageTeacherScopes) {
        return res.status(403).json({ message: "Only admins, teacher admins and the principal can change teachers" });
      }
      
      // Check if profile is claimed - admins cannot edit claimed profiles
      const existingTeacher = await storage.getTeacher(req.params.id);
      if (!existingTeacher) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      
      // Scope (subjects and classes) is set by IT admins, teacher admins and the principal.
      // Admin notes and personal fields are for IT admins; personal fields of a claimed
      // profile belong to the teacher. Staff role and hiding are for the owner only.
      const scopeFields = ["subjects", "sections"] as const;
      const adminFields = [...scopeFields, "adminNotes"] as const;
      const personalFields = ["name", "photoUrl", "description", "academicAchievements", "classroomRules"] as const;
      let allowed: string[];
      if (access.isItAdmin) {
        allowed = existingTeacher.isClaimed ? [...adminFields] : [...adminFields, ...personalFields];
      } else {
        allowed = [...scopeFields];
      }
      const updates: Record<string, unknown> = {};
      for (const key of allowed) {
        if (req.body[key] !== undefined) updates[key] = req.body[key];
      }
      for (const key of ["subjects", "sections"]) {
        const value = updates[key];
        if (value !== undefined && value !== null && !(Array.isArray(value) && value.every((v) => typeof v === "string"))) {
          return res.status(400).json({ message: `${key} must be a list` });
        }
      }
      if (access.isOwner) {
        if (req.body.staffRole !== undefined) {
          if (!isStaffRole(req.body.staffRole)) {
            return res.status(400).json({ message: "Staff role must be teacher, teacher_admin or principal" });
          }
          updates.staffRole = req.body.staffRole;
        }
        if (typeof req.body.isHidden === "boolean") updates.isHidden = req.body.isHidden;
      }
      const teacher = await storage.updateTeacher(req.params.id, updates);
      if (!teacher) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      console.log("[TEACHER UPDATE] Success");
      res.json(access.isItAdmin ? teacher : toPublicTeacher(teacher));
    } catch (error) {
      console.error("[TEACHER UPDATE] Error:", error instanceof Error ? error.message : String(error));
      console.error("[TEACHER UPDATE] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to update teacher" });
    }
  });
  
  // Generate teacher ID for existing teacher (admin only)
  app.post("/api/teachers/:id/generate-id", requireAdmin, async (req, res) => {
    try {
      const teacherProfileId = req.params.id;
      console.log("[TEACHER GENERATE ID] Generating ID for teacher:", teacherProfileId);
      
      const existingTeacher = await storage.getTeacher(teacherProfileId);
      if (!existingTeacher) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      
      if (existingTeacher.teacherId) {
        return res.status(400).json({ 
          message: "Teacher already has an ID assigned",
          teacherId: existingTeacher.teacherId 
        });
      }
      
      // Generate new teacher ID
      const newTeacherId = `T${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      
      const updatedTeacher = await storage.updateTeacher(teacherProfileId, { teacherId: newTeacherId });
      if (!updatedTeacher) {
        return res.status(500).json({ message: "Failed to update teacher with new ID" });
      }
      
      console.log("[TEACHER GENERATE ID] Success. Teacher", teacherProfileId, "assigned ID:", newTeacherId);
      res.json({ 
        message: "Teacher ID generated successfully",
        teacherId: newTeacherId,
        teacher: updatedTeacher
      });
    } catch (error) {
      console.error("[TEACHER GENERATE ID] Error:", error instanceof Error ? error.message : String(error));
      res.status(500).json({ message: "Failed to generate teacher ID" });
    }
  });
  
  // Claim teacher profile (teacher registration)
  app.post("/api/teachers/claim", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const { teacherId } = req.body;
      const userId = req.session.userId!;
      
      if (!teacherId) {
        return res.status(400).json({ message: "Teacher ID is required" });
      }
      
      console.log("[TEACHER CLAIM] User", userId, "attempting to claim teacherId:", teacherId);
      
      // Find teacher by teacherId (the registration code)
      const teacher = await storage.getTeacherByTeacherId(teacherId);
      if (!teacher) {
        return res.status(404).json({ message: "Invalid teacher ID. Please check the ID provided by admin." });
      }
      
      if (teacher.isClaimed) {
        return res.status(400).json({ message: "This teacher profile has already been claimed" });
      }
      
      const claimant = await storage.getUser(userId);
      if (claimant?.role !== "student") {
        return res.status(403).json({ message: "Only student accounts can be converted into teacher accounts" });
      }
      
      // Claim the profile
      const claimed = await storage.claimTeacherProfile(teacher.id, userId);
      if (!claimed) {
        return res.status(500).json({ message: "Failed to claim teacher profile" });
      }
      
      console.log("[TEACHER CLAIM] Success. Profile", teacher.id, "claimed by user", userId);
      res.json({ message: "Teacher profile claimed successfully", teacher: claimed });
    } catch (error) {
      console.error("[TEACHER CLAIM] Error:", error);
      res.status(500).json({ message: "Failed to claim teacher profile" });
    }
  });
  
  // Update teacher profile by self (teacher only)
  app.patch("/api/teachers/:id/self", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const teacherId = req.params.id;
      const userId = req.session.userId!;
      
      // Get the teacher profile
      const teacher = await storage.getTeacher(teacherId);
      if (!teacher) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      
      // Verify the user owns this profile
      if (teacher.claimedByUserId !== userId) {
        return res.status(403).json({ message: "You can only edit your own teacher profile" });
      }
      
      // Teachers can only update certain fields
      const { photoUrl, description, classroomRules, academicAchievements } = req.body;
      const updates = {
        ...(photoUrl !== undefined && { photoUrl }),
        ...(description !== undefined && { description }),
        ...(classroomRules !== undefined && { classroomRules }),
        ...(academicAchievements !== undefined && { academicAchievements }),
      };
      
      const updated = await storage.updateTeacherProfileBySelf(teacherId, updates);
      console.log("[TEACHER SELF UPDATE] Success for teacher", teacherId);
      res.json(updated);
    } catch (error) {
      console.error("[TEACHER SELF UPDATE] Error:", error);
      res.status(500).json({ message: "Failed to update teacher profile" });
    }
  });

  // Delete teacher (admin only)
  app.delete("/api/teachers/:id", requireAdmin, async (req, res) => {
    try {
      console.log("[TEACHER DELETE] Deleting teacher:", req.params.id);
      const deleted = await storage.deleteTeacher(req.params.id);
      if (!deleted) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      console.log("[TEACHER DELETE] Success");
      res.json({ message: "Teacher deleted successfully" });
    } catch (error) {
      console.error("[TEACHER DELETE] Error:", error instanceof Error ? error.message : String(error));
      console.error("[TEACHER DELETE] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to delete teacher" });
    }
  });
  
  // Create teacher review
  app.post("/api/teachers/:id/reviews", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      // Moderate review comment before saving (only if comment is provided)
      if (req.body.comment?.trim()) {
        await requireModeration(req.body.comment);
      }
      
      const reviewData = insertTeacherReviewSchema.parse({
        ...req.body,
        teacherId: req.params.id,
        studentId: req.session.userId!,
      });
      const review = await storage.createTeacherReview(reviewData);
      res.json(review);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      // Handle unique constraint violation for duplicate reviews
      if (error instanceof Error && (error.message.includes("unique") || error.message.includes("duplicate"))) {
        return res.status(409).json({ message: "You have already submitted a review for this teacher" });
      }
      res.status(500).json({ message: "Failed to create review" });
    }
  });
  
  // Get teacher reviews
  app.get("/api/teachers/:id/reviews", requireAuth, async (req, res) => {
    try {
      const reviews = await storage.getTeacherReviews(req.params.id);
      res.json(reviews);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch reviews" });
    }
  });

  // Create or update teacher feedback
  app.post("/api/teachers/:id/feedback", requireAuth, requireNonVisitor, requireStudent, async (req, res) => {
    try {
      console.log("[FEEDBACK CREATE] Received body:", JSON.stringify(req.body));
      const feedbackData = insertTeacherFeedbackSchema.parse({
        ...req.body,
        teacherId: req.params.id,
        studentId: req.session.userId!,
      });
      console.log("[FEEDBACK CREATE] Validated data:", JSON.stringify(feedbackData));
      const feedback = await storage.createTeacherFeedback(feedbackData);
      console.log("[FEEDBACK CREATE] Success:", feedback.id);
      res.json(feedback);
    } catch (error) {
      if (error instanceof z.ZodError) {
        console.error("[FEEDBACK CREATE] Validation error:", error.errors);
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      if (error instanceof Error && (error.message.includes("unique") || error.message.includes("duplicate"))) {
        return res.status(409).json({ message: "You have already submitted feedback for this teacher" });
      }
      console.error("[FEEDBACK CREATE] Error:", error instanceof Error ? error.message : String(error));
      console.error("[FEEDBACK CREATE] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to submit feedback" });
    }
  });

  // Update teacher feedback
  app.patch("/api/teachers/:id/feedback", requireAuth, requireNonVisitor, requireStudent, async (req, res) => {
    try {
      console.log("[FEEDBACK UPDATE] Received body:", JSON.stringify(req.body));
      const teacherId = req.params.id;
      const studentId = req.session.userId!;

      // Check if feedback exists
      const existing = await storage.getTeacherFeedbackByStudent(teacherId, studentId);
      if (!existing) {
        return res.status(404).json({ message: "No feedback found to update. Please submit new feedback first." });
      }

      // Validate update data (allow partial updates, only rating fields + notes)
      const updateData = insertTeacherFeedbackSchema
        .pick({ clarity: true, instruction: true, communication: true, patience: true, motivation: true, improvement: true, notes: true })
        .partial()
        .parse(req.body);
      const updated = await storage.updateTeacherFeedback(teacherId, studentId, updateData);
      
      if (!updated) {
        return res.status(500).json({ message: "Failed to update feedback" });
      }

      console.log("[FEEDBACK UPDATE] Success:", updated.id);
      res.json(updated);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      console.error("[FEEDBACK UPDATE] Error:", error instanceof Error ? error.message : String(error));
      console.error("[FEEDBACK UPDATE] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to update feedback" });
    }
  });

  // Get user's feedback for a teacher
  app.get("/api/teachers/:id/feedback/my-feedback", requireAuth, async (req, res) => {
    try {
      const teacherId = req.params.id;
      const studentId = req.session.userId;

      if (!studentId) {
        return res.status(401).json({ message: "Authentication required" });
      }

      const feedback = await storage.getTeacherFeedbackByStudent(teacherId, studentId);
      res.json(feedback || null);
    } catch (error) {
      console.error("[FEEDBACK GET USER] Error:", error instanceof Error ? error.message : String(error));
      res.status(500).json({ message: "Failed to fetch feedback" });
    }
  });

  // Get teacher feedback statistics (visible to all users)
  app.get("/api/teachers/:id/feedback", requireAuth, async (req, res) => {
    try {
      console.log("[FEEDBACK STATS] Fetching feedback for teacher:", req.params.id);
      const stats = await storage.getTeacherFeedbackStats(req.params.id);
      console.log("[FEEDBACK STATS] Success");
      res.json(stats);
    } catch (error) {
      console.error("[FEEDBACK STATS] Error:", error instanceof Error ? error.message : String(error));
      console.error("[FEEDBACK STATS] Full error:", error);
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ message: "Failed to fetch feedback statistics" });
    }
  });

  // ==================== POST COMMENTS ====================
  app.post("/api/posts/:postId/comments", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      if (!(await canAccessPost(req, req.params.postId))) {
        return res.status(404).json({ message: "Post not found" });
      }
      if (req.body.content?.trim()) {
        await requireModeration(req.body.content);
      }
      const commentData = insertPostCommentSchema.parse({
        ...req.body,
        postId: req.params.postId,
        authorId: req.session.userId!,
      });
      
      const comment = await storage.createPostComment(commentData);
      res.json(comment);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      res.status(500).json({ message: "Failed to create comment" });
    }
  });

  app.get("/api/posts/:postId/comments", requireAuth, async (req, res) => {
    try {
      if (!(await canAccessPost(req, req.params.postId))) {
        return res.status(404).json({ message: "Post not found" });
      }
      const comments = await storage.getPostComments(req.params.postId);
      res.json(comments);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch comments" });
    }
  });

  // ==================== EVENT COMMENTS ====================
  app.post("/api/events/:eventId/comments", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      if (!(await canAccessEvent(req, req.params.eventId))) {
        return res.status(404).json({ message: "Event not found" });
      }
      if (req.body.content?.trim()) {
        await requireModeration(req.body.content);
      }
      const commentData = insertEventCommentSchema.parse({
        ...req.body,
        eventId: req.params.eventId,
        authorId: req.session.userId!,
      });
      
      const comment = await storage.createEventComment(commentData);
      res.json(comment);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      res.status(500).json({ message: "Failed to create comment" });
    }
  });

  app.get("/api/events/:eventId/comments", requireAuth, async (req, res) => {
    try {
      if (!(await canAccessEvent(req, req.params.eventId))) {
        return res.status(404).json({ message: "Event not found" });
      }
      const comments = await storage.getEventComments(req.params.eventId);
      res.json(comments);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch comments" });
    }
  });


  // ==================== FRIENDS ====================
  app.post("/api/friends/request", requireNonVisitor, async (req, res) => {
    try {
      const { receiverId } = req.body;
      const senderId = req.session.userId!;
      
      if (!receiverId || typeof receiverId !== "string" || !(await storage.getUser(receiverId))) {
        return res.status(400).json({ message: "User not found" });
      }
      
      if (senderId === receiverId) {
        return res.status(400).json({ message: "Cannot send friend request to yourself" });
      }
      
      const existingFriendship = await storage.getFriendship(senderId, receiverId);
      if (existingFriendship) {
        return res.status(400).json({ message: "Friend request already exists or you are already friends" });
      }
      
      const friendship = await storage.sendFriendRequest(senderId, receiverId);
      res.json(friendship);
    } catch (error) {
      console.error("Send friend request error:", error);
      res.status(500).json({ message: "Failed to send friend request" });
    }
  });

  app.post("/api/friends/accept/:friendshipId", requireNonVisitor, async (req, res) => {
    try {
      const friendship = await storage.acceptFriendRequest(req.params.friendshipId, req.session.userId!);
      if (!friendship) {
        return res.status(404).json({ message: "Friend request not found" });
      }
      res.json(friendship);
    } catch (error) {
      console.error("Accept friend request error:", error);
      res.status(500).json({ message: "Failed to accept friend request" });
    }
  });

  app.post("/api/friends/reject/:friendshipId", requireNonVisitor, async (req, res) => {
    try {
      const friendship = await storage.rejectFriendRequest(req.params.friendshipId, req.session.userId!);
      if (!friendship) {
        return res.status(404).json({ message: "Friend request not found" });
      }
      res.json(friendship);
    } catch (error) {
      console.error("Reject friend request error:", error);
      res.status(500).json({ message: "Failed to reject friend request" });
    }
  });

  app.get("/api/friends", requireNonVisitor, async (req, res) => {
    try {
      const friends = await storage.getFriends(req.session.userId!);
      res.json(friends.map(toPublicUser));
    } catch (error) {
      console.error("Get friends error:", error);
      res.status(500).json({ message: "Failed to fetch friends" });
    }
  });

  app.get("/api/friends/requests", requireNonVisitor, async (req, res) => {
    try {
      const requests = await storage.getPendingFriendRequests(req.session.userId!);
      res.json(requests.map((r) => ({ ...r, initiator: toPublicUser(r.initiator) })));
    } catch (error) {
      console.error("Get friend requests error:", error);
      res.status(500).json({ message: "Failed to fetch friend requests" });
    }
  });

  app.delete("/api/friends/:friendId", requireNonVisitor, async (req, res) => {
    try {
      await storage.unfriend(req.session.userId!, req.params.friendId);
      res.json({ message: "Friend removed successfully" });
    } catch (error) {
      console.error("Unfriend error:", error);
      res.status(500).json({ message: "Failed to remove friend" });
    }
  });

  // ==================== CHAT ====================
  app.post("/api/chat/messages", requireNonVisitor, async (req, res) => {
    try {
      const messageData = insertChatMessageSchema.parse({
        ...req.body,
        senderId: req.session.userId!,
      });
      
      const friendship = await storage.getFriendship(messageData.senderId, messageData.receiverId);
      if (!friendship || friendship.status !== "accepted") {
        return res.status(403).json({ message: "Can only send messages to friends" });
      }
      
      const moderation = await moderateContentEnhanced(messageData.content, "chat message");
      
      if (moderation.isViolation && moderation.severity && moderation.violationType) {
        const violationCount = await storage.getUserViolationCount(messageData.senderId);
        
        const violation = await storage.createViolation({
          contentType: "chat_message",
          contentId: "pending",
          authorId: messageData.senderId,
          violationType: moderation.violationType,
          severity: moderation.severity,
          detectedBy: "ai",
          aiConfidence: moderation.confidence,
          aiReasoning: moderation.reasoning,
          reportedById: null,
        });
        
        const punishment = calculatePunishment(moderation.violationType, moderation.severity, violationCount);
        
        await storage.createPunishment({
          userId: messageData.senderId,
          violationId: violation.id,
          punishmentType: punishment.punishmentType,
          credibilityPenalty: punishment.credibilityPenalty,
          banUntil: punishment.banDurationHours ? new Date(Date.now() + punishment.banDurationHours * 60 * 60 * 1000) : null,
          notes: `AI detected ${moderation.violationType} (${moderation.severity}) in chat message`,
        });
        
        await storage.applyPunishment(
          messageData.senderId,
          punishment.credibilityPenalty,
          punishment.banDurationHours ? new Date(Date.now() + punishment.banDurationHours * 60 * 60 * 1000) : undefined,
          punishment.punishmentType === "permanent_ban"
        );
        
        return res.status(400).json({ 
          message: `Message blocked: ${moderation.reasoning}`,
          punishment: punishment.punishmentType,
          credibilityLost: punishment.credibilityPenalty
        });
      }
      
      const message = await storage.sendChatMessage(messageData.senderId, messageData.receiverId, messageData.content);
      res.json(message);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid message", errors: error.errors });
      }
      console.error("Send message error:", error);
      res.status(500).json({ message: "Failed to send message" });
    }
  });

  app.get("/api/chat/messages/:friendId", requireNonVisitor, async (req, res) => {
    try {
      const messages = await storage.getChatMessages(req.session.userId!, req.params.friendId);
      res.json(messages);
    } catch (error) {
      console.error("Get messages error:", error);
      res.status(500).json({ message: "Failed to fetch messages" });
    }
  });

  app.patch("/api/chat/messages/:messageId/read", requireNonVisitor, async (req, res) => {
    try {
      const message = await storage.markMessageAsRead(req.params.messageId, req.session.userId!);
      if (!message) {
        return res.status(404).json({ message: "Message not found" });
      }
      res.json(message);
    } catch (error) {
      console.error("Mark message as read error:", error);
      res.status(500).json({ message: "Failed to mark message as read" });
    }
  });

  app.get("/api/chat/unread-count", requireNonVisitor, async (req, res) => {
    try {
      const count = await storage.getUnreadMessageCount(req.session.userId!);
      res.json({ count });
    } catch (error) {
      console.error("Get unread count error:", error);
      res.status(500).json({ message: "Failed to fetch unread count" });
    }
  });

  // ==================== STUDY SOURCES ====================
  
  // Get study sources (with scope filtering)
  app.get("/api/study-sources", requireAuth, async (req, res) => {
    try {
      const { scopeId } = req.query;
      const userId = req.session.userId;
      
      // No scope (or "public") means public sources only; never return every scope at once
      const targetScope = !scopeId || scopeId === "public" ? null : (scopeId as string);
      if (!(await canAccessScope(req, targetScope))) {
        return res.status(403).json({ message: "You don't have access to this scope" });
      }
      
      const sources = await storage.getStudySources(targetScope);
      
      // Enrich with author info
      const enrichedSources = await Promise.all(sources.map(async (source) => {
        const author = await storage.getUser(source.authorId);
        return {
          ...source,
          author: author ? { id: author.id, username: author.username, name: author.name, avatarUrl: author.avatarUrl } : null,
        };
      }));
      
      res.json(enrichedSources);
    } catch (error) {
      console.error("[STUDY SOURCES GET] Error:", error);
      res.status(500).json({ message: "Failed to fetch study sources" });
    }
  });
  
  // Create study source with file upload
  app.post("/api/study-sources", requireAuth, requireNonVisitor, uploadSingle("file"), async (req, res) => {
    try {
      const userId = req.session.userId!;
      const file = req.file;
      
      if (!file) {
        return res.status(400).json({ message: "File is required" });
      }
      
      const { subject, title, description, scopeId } = req.body;
      
      // Validate required fields
      if (!subject) {
        return res.status(400).json({ message: "Subject is required" });
      }
      
      // Check scope access if not public
      if (scopeId && scopeId !== "public" && !(await storage.hasAccessToScope(userId, scopeId))) {
        return res.status(403).json({ message: "You don't have access to this scope" });
      }
      
      const sourceData = {
        authorId: userId,
        scopeId: scopeId === "public" ? null : scopeId,
        fileName: file.originalname,
        fileUrl: `/uploads/${file.filename}`,
        fileSize: file.size,
        fileType: file.mimetype,
        subject,
        title: title || null,
        description: description || null,
      };
      
      const source = await storage.createStudySource(sourceData);
      console.log("[STUDY SOURCE CREATE] Success:", source.id);
      res.json(source);
    } catch (error) {
      console.error("[STUDY SOURCE CREATE] Error:", error);
      res.status(500).json({ message: "Failed to create study source" });
    }
  });
  
  // Delete study source (author or admin only)
  app.delete("/api/study-sources/:id", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const sourceId = req.params.id;
      const userId = req.session.userId!;
      
      const source = await storage.getStudySource(sourceId);
      if (!source) {
        return res.status(404).json({ message: "Study source not found" });
      }
      
      const user = await storage.getUser(userId);
      if (source.authorId !== userId && user?.role !== "admin") {
        return res.status(403).json({ message: "You can only delete your own study sources" });
      }
      
      const deleted = await storage.deleteStudySource(sourceId);
      if (!deleted) {
        return res.status(500).json({ message: "Failed to delete study source" });
      }
      await deleteUploadedFile(source.fileUrl);
      
      console.log("[STUDY SOURCE DELETE] Success:", sourceId);
      res.json({ message: "Study source deleted successfully" });
    } catch (error) {
      console.error("[STUDY SOURCE DELETE] Error:", error);
      res.status(500).json({ message: "Failed to delete study source" });
    }
  });

  // ==================== REPORTS ====================
  
  // Create a report
  app.post("/api/reports", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { reason, reportedUserId, reportedPostId, reportedEventId, reportedStudySourceId } = req.body;
      
      if (!reason || reason.trim().length < 5) {
        return res.status(400).json({ message: "Reason must be at least 5 characters" });
      }
      
      // Ensure at least one target is specified
      if (!reportedUserId && !reportedPostId && !reportedEventId && !reportedStudySourceId) {
        return res.status(400).json({ message: "Must specify what you are reporting" });
      }
      
      const report = await storage.createReport({
        reporterId: userId,
        reason: reason.trim(),
        reportedUserId: reportedUserId || null,
        reportedPostId: reportedPostId || null,
        reportedEventId: reportedEventId || null,
        reportedStudySourceId: reportedStudySourceId || null,
      });
      
      console.log("[REPORT CREATE] Success:", report.id);
      res.json(report);
    } catch (error) {
      console.error("[REPORT CREATE] Error:", error);
      res.status(500).json({ message: "Failed to create report" });
    }
  });
  
  // Get all reports (admin only)
  app.get("/api/reports", requireAuth, requireAdmin, async (req, res) => {
    try {
      const status = req.query.status as string | undefined;
      const allReports = await storage.getReports(status);
      res.json(allReports);
    } catch (error) {
      console.error("[REPORTS GET] Error:", error);
      res.status(500).json({ message: "Failed to get reports" });
    }
  });
  
  // Resolve a report (admin only)
  app.patch("/api/reports/:id/resolve", requireAuth, requireAdmin, async (req, res) => {
    try {
      const reportId = req.params.id;
      const adminId = req.session.userId!;
      const { status, notes } = req.body;
      
      if (status !== "resolved" && status !== "dismissed") {
        return res.status(400).json({ message: "Status must be 'resolved' or 'dismissed'" });
      }
      
      const updated = await storage.resolveReport(reportId, adminId, status, notes);
      if (!updated) {
        return res.status(404).json({ message: "Report not found" });
      }
      
      console.log("[REPORT RESOLVE] Success:", reportId, status);
      res.json(updated);
    } catch (error) {
      console.error("[REPORT RESOLVE] Error:", error);
      res.status(500).json({ message: "Failed to resolve report" });
    }
  });

  // ==================== USER PREFERENCES ====================
  
  // Update language and theme preferences
  app.patch("/api/users/preferences", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { language, theme } = req.body;
      
      const prefs: { language?: "en" | "ar"; theme?: "light" | "dark" | "system" } = {};
      if (language && (language === "en" || language === "ar")) {
        prefs.language = language;
      }
      if (theme && (theme === "light" || theme === "dark" || theme === "system")) {
        prefs.theme = theme;
      }
      
      if (Object.keys(prefs).length === 0) {
        return res.status(400).json({ message: "No valid preferences to update" });
      }
      
      const updated = await storage.updateUserPreferences(userId, prefs);
      if (!updated) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password: _, ...userWithoutPassword } = updated;
      res.json(userWithoutPassword);
    } catch (error) {
      console.error("[USER PREFERENCES] Error:", error);
      res.status(500).json({ message: "Failed to update preferences" });
    }
  });
  
  // Accept terms
  app.post("/api/users/accept-terms", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const updated = await storage.acceptTerms(userId);
      if (!updated) {
        return res.status(404).json({ message: "User not found" });
      }
      
      const { password: _, ...userWithoutPassword } = updated;
      res.json(userWithoutPassword);
    } catch (error) {
      console.error("[ACCEPT TERMS] Error:", error);
      res.status(500).json({ message: "Failed to accept terms" });
    }
  });

  // ==================== TEACHER FULL PROFILE EDIT ====================
  
  // Teacher updates their own full profile (name, photo, subjects, sections)
  app.patch("/api/teachers/:id/full", requireAuth, requireNonVisitor, async (req, res) => {
    try {
      const teacherId = req.params.id;
      const userId = req.session.userId!;
      
      const user = await storage.getUser(userId);
      if (!user || user.role !== "teacher") {
        return res.status(403).json({ message: "Only teachers can edit their profiles" });
      }
      
      const teacher = await storage.getTeacher(teacherId);
      if (!teacher) {
        return res.status(404).json({ message: "Teacher not found" });
      }
      
      // Check if user owns this profile
      if (teacher.claimedByUserId !== userId) {
        return res.status(403).json({ message: "You can only edit your own profile" });
      }
      
      // Subjects and sections are assigned by admins (they drive schedule auto-population)
      const { name, photoUrl, description, classroomRules, academicAchievements } = req.body;
      
      const updates: any = {};
      if (name) updates.name = name;
      if (photoUrl !== undefined) updates.photoUrl = photoUrl;
      if (description !== undefined) updates.description = description;
      if (classroomRules) updates.classroomRules = classroomRules;
      if (academicAchievements) updates.academicAchievements = academicAchievements;
      
      const updated = await storage.updateTeacherFullProfile(teacherId, updates);
      if (!updated) {
        return res.status(500).json({ message: "Failed to update profile" });
      }
      
      console.log("[TEACHER FULL PROFILE] Updated:", teacherId);
      res.json(updated);
    } catch (error) {
      console.error("[TEACHER FULL PROFILE] Error:", error);
      res.status(500).json({ message: "Failed to update teacher profile" });
    }
  });

  // ==================== FILE UPLOADS ====================
  
  // Serve uploaded files safely (fixed types, no sniffing, documents download).
  // A file is only served while its post or study file exists, and files that belong to a
  // grade or class are only served to people who can open that grade or class.
  app.get("/uploads/:name", serveUpload(async (req, url) => {
    const [post] = await db.select({ scopeId: posts.scopeId }).from(posts).where(eq(posts.mediaUrl, url)).limit(1);
    if (post) return canAccessScope(req, post.scopeId);
    const [source] = await db.select({ scopeId: studySources.scopeId }).from(studySources).where(eq(studySources.fileUrl, url)).limit(1);
    if (source) return canAccessScope(req, source.scopeId);
    return false;
  }));

  // Any other /api address does not exist: say so instead of falling through to the web page
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ message: "Not found" });
  });

  const httpServer = createServer(app);

  return httpServer;
}
