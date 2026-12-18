import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, timestamp, boolean, real, pgEnum, unique, json } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Enums
export const userRoleEnum = pgEnum("user_role", ["student", "admin", "visitor", "teacher"]);
export const accountStatusEnum = pgEnum("account_status", ["active", "threatened", "suspended"]);
export const scopeTypeEnum = pgEnum("scope_type", ["grade", "section", "public"]);
export const eventTypeEnum = pgEnum("event_type", ["curricular", "extracurricular"]);
export const friendStatusEnum = pgEnum("friend_status", ["pending", "accepted", "rejected"]);
export const violationTypeEnum = pgEnum("violation_type", ["spam", "offensive", "hate_speech", "harassment", "inappropriate"]);
export const violationSeverityEnum = pgEnum("violation_severity", ["low", "medium", "high", "critical"]);
export const detectionSourceEnum = pgEnum("detection_source", ["ai", "user_report", "admin"]);
export const punishmentTypeEnum = pgEnum("punishment_type", ["warning", "credibility_reduction", "temp_ban", "permanent_ban"]);
export const reportStatusEnum = pgEnum("report_status", ["pending", "resolved", "dismissed"]);
export const languageEnum = pgEnum("language", ["en", "ar"]);
export const themeEnum = pgEnum("theme", ["light", "dark", "system"]);
export const complaintStatusEnum = pgEnum("complaint_status", ["new", "reviewing", "resolved", "dismissed"]);
export const complaintCategoryEnum = pgEnum("complaint_category", [
  "academic",
  "teachers",
  "facilities",
  "safety",
  "administration",
  "other",
]);

// Users table with reputation and credibility
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Authentication fields
  username: text("username").notNull().unique(), // 2-5 names, letters/periods/hyphens/commas only
  studentId: text("student_id").notNull().unique(), // Admin-assigned ID required for registration
  email: text("email").notNull().unique(),
  phone: text("phone"),
  password: text("password").notNull(),
  name: text("name").notNull(),
  role: userRoleEnum("role").notNull().default("student"),
  isSpecialAdmin: boolean("is_special_admin").notNull().default(false), // For initial admin accounts

  // Student Parliament member: a tag any student can wear, set by admins
  isParliamentMember: boolean("is_parliament_member").notNull().default(false),
  
  // Grade and Class assignment (for students)
  grade: integer("grade"), // 1-6 for grades 1-6, null for admins
  className: text("class_name"), // "A"-"E"; optional for admins (set from the Admin page)
  
  // Teacher profile link (for teacher role)
  teacherProfileId: varchar("teacher_profile_id"), // Links to teachers.id when role is 'teacher'
  
  // Gamification fields
  credibilityScore: real("credibility_score").notNull().default(50.0), // 0-100 scale
  reputationScore: real("reputation_score").notNull().default(0.0),
  accountStatus: accountStatusEnum("account_status").notNull().default("active"),
  
  // Optional user details (private)
  transportDetails: text("transport_details"),
  
  // Avatar & bio
  avatarUrl: text("avatar_url"),
  bio: text("bio"),
  
  // Hobbies (max 5)
  hobbies: text("hobbies").array(),
  
  // Hexagon Tendency Charts - 3 hexagons with 6 metrics each
  // Total points per hexagon: 33, each metric max: 10 (defaults 6+6+6+5+5+5 = 33)
  
  // Social Personality Hexagon (6 metrics)
  empathy: integer("empathy").default(6),
  angerManagement: integer("anger_management").default(6),
  cooperation: integer("cooperation").default(6),
  selfConfidence: integer("self_confidence").default(5),
  acceptingCriticism: integer("accepting_criticism").default(5),
  listening: integer("listening").default(5),
  
  // Skills & Abilities Hexagon (6 metrics)
  problemSolving: integer("problem_solving").default(6),
  creativity: integer("creativity").default(6),
  memoryFocus: integer("memory_focus").default(6),
  planningOrganization: integer("planning_organization").default(5),
  communicationExpression: integer("communication_expression").default(5),
  leadershipInitiative: integer("leadership_initiative").default(5),
  
  // Interests Hexagon (6 metrics)
  artisticCreative: integer("artistic_creative").default(6),
  athleticPhysical: integer("athletic_physical").default(6),
  technicalTech: integer("technical_tech").default(6),
  linguisticReading: integer("linguistic_reading").default(5),
  socialHumanitarian: integer("social_humanitarian").default(5),
  naturalEnvironmental: integer("natural_environmental").default(5),
  
  // User preferences
  language: languageEnum("language").notNull().default("en"),
  theme: themeEnum("theme").notNull().default("system"),
  
  // Terms acceptance
  termsAcceptedAt: timestamp("terms_accepted_at"),
  
  // Metadata
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Reports table for user-generated content moderation
export const reports = pgTable("reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reporterId: varchar("reporter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Polymorphic targets (only one should be set)
  reportedUserId: varchar("reported_user_id").references(() => users.id, { onDelete: "cascade" }),
  reportedPostId: varchar("reported_post_id").references(() => posts.id, { onDelete: "cascade" }),
  reportedEventId: varchar("reported_event_id").references(() => events.id, { onDelete: "cascade" }),
  reportedStudySourceId: varchar("reported_study_source_id").references(() => studySources.id, { onDelete: "cascade" }),
  
  reason: text("reason").notNull(),
  status: reportStatusEnum("status").notNull().default("pending"),
  
  // Admin resolution
  resolvedById: varchar("resolved_by_id").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  resolutionNotes: text("resolution_notes"),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Scopes define the three-tier access system: public (square), grade, and section (class)
export const scopes = pgTable("scopes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  type: scopeTypeEnum("type").notNull(),
  gradeNumber: integer("grade_number"), // 1-6 for grade scopes, null for section/public
  sectionName: text("section_name"), // e.g., "1-A" for class sections, null for grades/public
  accessCode: text("access_code"), // null for public scope, otherwise required and unique
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Digital Keys - stores unlocked scopes per user (key persistence)
export const digitalKeys = pgTable("digital_keys", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  scopeId: varchar("scope_id").notNull().references(() => scopes.id, { onDelete: "cascade" }),
  unlockedAt: timestamp("unlocked_at").notNull().defaultNow(),
});

// Admin Succession history
export const adminSuccessions = pgTable("admin_successions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  previousAdminId: varchar("previous_admin_id").notNull().references(() => users.id),
  newAdminId: varchar("new_admin_id").notNull().references(() => users.id),
  handoverDate: timestamp("handover_date").notNull().defaultNow(),
  notes: text("notes"),
});

// Admin Student IDs - Username + ID pairs that can be assigned to new students
export const adminStudentIds = pgTable("admin_student_ids", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(), // The pre-assigned username (e.g., "John.Smith"), must be unique
  studentId: text("student_id").notNull().unique(), // The auto-generated random ID
  grade: integer("grade").notNull(), // 1-6 for grades
  className: text("class_name").notNull(), // "A"-"E"
  isParliamentMember: boolean("is_parliament_member").notNull().default(false), // Student becomes a Parliament member on sign-up
  isAssigned: boolean("is_assigned").notNull().default(false), // Whether this ID has been used
  assignedToUserId: varchar("assigned_to_user_id").references(() => users.id), // Which user claimed this ID
  createdByAdminId: varchar("created_by_admin_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  assignedAt: timestamp("assigned_at"),
});

// Posts with credibility and scope
export const posts = pgTable("posts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  authorId: varchar("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  scopeId: varchar("scope_id").references(() => scopes.id), // null for public square
  
  // Content
  content: text("content").notNull(),
  mediaUrl: text("media_url"), // for images, audio, etc.
  mediaType: text("media_type"), // 'image', 'audio', 'gif', etc.
  
  // Teacher post flag for special styling (lustered posts)
  isTeacherPost: boolean("is_teacher_post").notNull().default(false),
  
  // Credibility
  credibilityRating: real("credibility_rating").notNull().default(50.0), // 0-100 scale
  
  // Engagement
  likesCount: integer("likes_count").notNull().default(0),
  commentsCount: integer("comments_count").notNull().default(0),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Post Reactions (likes)
export const postReactions = pgTable("post_reactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: varchar("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  uniquePostUser: unique().on(table.postId, table.userId),
}));

// Events with RSVP tracking
export const events = pgTable("events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  eventType: eventTypeEnum("event_type").notNull(),
  scopeId: varchar("scope_id").references(() => scopes.id),
  
  startTime: timestamp("start_time").notNull(),
  endTime: timestamp("end_time"),
  location: text("location"),
  
  imageUrl: text("image_url"),
  
  createdById: varchar("created_by_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Event RSVPs
export const eventRsvps = pgTable("event_rsvps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventId: varchar("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  rsvpedAt: timestamp("rsvped_at").notNull().defaultNow(),
}, (table) => ({
  uniqueEventUser: unique().on(table.eventId, table.userId),
}));

// Schedules (class timetables)
export const schedules = pgTable("schedules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  scopeId: varchar("scope_id").notNull().references(() => scopes.id), // Must be section level
  
  dayOfWeek: integer("day_of_week").notNull(), // 1-7 (Monday-Sunday)
  periodNumber: integer("period_number").notNull(), // 1-7
  
  teacherName: text("teacher_name"),
  subject: text("subject"),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Teachers
export const teachers = pgTable("teachers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  
  // Teacher claim system
  teacherId: text("teacher_id").unique(), // Auto-generated ID for teacher registration (like student IDs)
  claimedByUserId: varchar("claimed_by_user_id").references(() => users.id), // User who claimed this profile
  isClaimed: boolean("is_claimed").notNull().default(false), // Whether a teacher account has claimed this profile
  
  name: text("name").notNull(),
  photoUrl: text("photo_url"),
  description: text("description"), // Admin-written description of the teacher
  academicAchievements: text("academic_achievements").array(), // Degrees, certifications, awards
  
  // Subject and section management
  subjects: text("subjects").array(), // e.g., ["Math", "Physics"]
  sections: text("sections").array(), // e.g., ["1-A", "1-B", "2-A"]
  
  // Dynamic data
  classroomRules: text("classroom_rules").array(),
  
  // Admin-only notes (visible only to admins)
  adminNotes: text("admin_notes"),

  // School staff role, set only by the owner: "teacher", "teacher_admin" (school administrator)
  // or "principal". Teacher admins and the principal manage schedules and teachers' scopes.
  staffRole: text("staff_role").notNull().default("teacher"),
  // Hidden from the Teachers list for students (teacher admins are hidden by default)
  isHidden: boolean("is_hidden").notNull().default(false),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const STAFF_ROLES = ["teacher", "teacher_admin", "principal"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

// Settings - for application-wide configuration
export const settings = pgTable("settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: text("key").notNull().unique(), // e.g., "donationUrl"
  value: text("value"), // The actual value (e.g., URL to donation page)
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Anonymous complaints. No account needed; one per sender, tracked by a keyed hash of the IP
// (the raw IP is never stored). An admin's reset clears the hashes so earlier senders can send again.
export const complaints = pgTable("complaints", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  category: complaintCategoryEnum("category").notNull().default("other"),
  subject: text("subject"),
  message: text("message").notNull(),
  grade: integer("grade"), // optional, 1-6
  ipHash: text("ip_hash").unique(), // null after a reset: the complaint no longer blocks its sender
  status: complaintStatusEnum("status").notNull().default("new"),
  adminNotes: text("admin_notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ==================== FORMS & POLLS ====================
export const formKindEnum = pgEnum("form_kind", ["form", "poll"]);
export const formAudienceEnum = pgEnum("form_audience", ["members", "public"]);
export const formQuestionTypeEnum = pgEnum("form_question_type", ["short_text", "paragraph", "single_choice", "multi_choice", "scale", "grid", "page"]);

// Forms and polls made by admins, teachers and Parliament members
export const forms = pgTable("forms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  kind: formKindEnum("kind").notNull().default("form"),
  // members: signed-in accounts, one answer each. public: visitors too (bot-checked, one answer per connection)
  audience: formAudienceEnum("audience").notNull().default("members"),
  isMandatory: boolean("is_mandatory").notNull().default(false), // reminds everyone who hasn't answered yet
  creatorId: varchar("creator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  isAnonymous: boolean("is_anonymous").notNull().default(false), // hides who answered from everyone
  showResults: boolean("show_results").notNull().default(true), // false: only the creator and admins see results
  isOpen: boolean("is_open").notNull().default(true),
  allowEdits: boolean("allow_edits").notNull().default(false), // members can change their answer while the form is open
  confirmationMessage: text("confirmation_message"), // shown after answering
  closesAt: timestamp("closes_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Questions in order. A "page" question starts a new page (its prompt is the page title) and is not answered.
export const formQuestions = pgTable("form_questions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  formId: varchar("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  type: formQuestionTypeEnum("type").notNull(),
  prompt: text("prompt").notNull(),
  helpText: text("help_text"),
  required: boolean("required").notNull().default(false),
  options: text("options").array(), // choices, or grid rows
  columns: text("columns").array(), // grid columns
  allowOther: boolean("allow_other").notNull().default(false),
  scaleMin: integer("scale_min"),
  scaleMax: integer("scale_max"),
  scaleLowLabel: text("scale_low_label"),
  scaleHighLabel: text("scale_high_label"),
});

// One row per answer: a member (userId) or, on public forms, a visitor (keyed hash of their IP, never the IP)
export const formResponses = pgTable("form_responses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  formId: varchar("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  ipHash: text("ip_hash"),
  submittedAt: timestamp("submitted_at").notNull().defaultNow(),
}, (table) => ({
  uniqueFormUser: unique().on(table.formId, table.userId),
  uniqueFormIp: unique().on(table.formId, table.ipHash),
}));

// Answers: text, a choice, a list of choices, a number (scale) or a { row: column } object (grid)
export const formAnswers = pgTable("form_answers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  responseId: varchar("response_id").notNull().references(() => formResponses.id, { onDelete: "cascade" }),
  questionId: varchar("question_id").notNull().references(() => formQuestions.id, { onDelete: "cascade" }),
  value: json("value").notNull(),
}, (table) => ({
  uniqueResponseQuestion: unique().on(table.responseId, table.questionId),
}));

export type Form = typeof forms.$inferSelect;
export type InsertForm = typeof forms.$inferInsert;
export type FormQuestion = typeof formQuestions.$inferSelect;
export type InsertFormQuestion = typeof formQuestions.$inferInsert;

// Password Reset Tokens for password recovery
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(), // Random secure token
  expiresAt: timestamp("expires_at").notNull(), // Token expires after 1 hour
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Failed Login Attempts - Track login failures for rate limiting (3 attempts max)
export const failedLoginAttempts = pgTable("failed_login_attempts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull(), // Track by username (not userId since user might not exist)
  attemptCount: integer("attempt_count").notNull().default(1),
  lastAttemptAt: timestamp("last_attempt_at").notNull().defaultNow(),
  lockedUntil: timestamp("locked_until"), // Account locked until this time (null if not locked)
});

// Remember Me Tokens - Device tracking for "remember me" functionality
export const rememberMeTokens = pgTable("remember_me_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(), // Secure random token stored in cookie
  deviceFingerprint: text("device_fingerprint"), // Optional device identifier
  lastUsedAt: timestamp("last_used_at").notNull().defaultNow(), // Track last activity
  expiresAt: timestamp("expires_at").notNull(), // Token expires after 7 days of inactivity
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Teacher Reviews
export const teacherReviews = pgTable("teacher_reviews", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  teacherId: varchar("teacher_id").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  studentId: varchar("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  rating: integer("rating").notNull(), // 1-5 stars
  comment: text("comment"),
  
  isModerated: boolean("is_moderated").notNull().default(false),
  moderatedById: varchar("moderated_by_id").references(() => users.id),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  uniqueTeacherStudent: unique().on(table.teacherId, table.studentId),
}));

// Teacher Feedback - detailed rating system
export const teacherFeedback = pgTable("teacher_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  teacherId: varchar("teacher_id").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  studentId: varchar("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // 6 rating questions (1-5 scale each)
  clarity: integer("clarity").notNull(), // Clarity of Instruction
  instruction: integer("instruction").notNull(), // Quality of Instruction
  communication: integer("communication").notNull(), // Communication Skills
  patience: integer("patience").notNull(), // Patience & Understanding
  motivation: integer("motivation").notNull(), // Student Motivation
  improvement: integer("improvement").notNull(), // Encourages Improvement
  
  notes: text("notes"), // Optional additional notes
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  uniqueTeacherStudent: unique().on(table.teacherId, table.studentId),
}));

// Post Accuracy Ratings - users rate post accuracy (1-5 stars)
export const postAccuracyRatings = pgTable("post_accuracy_ratings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: varchar("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  rating: integer("rating").notNull(), // 1-5 stars, default 3
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  uniqueUserPost: unique().on(table.postId, table.userId),
}));

// Post Comments
export const postComments = pgTable("post_comments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: varchar("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  authorId: varchar("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  content: text("content").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Event Comments
export const eventComments = pgTable("event_comments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventId: varchar("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  authorId: varchar("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  content: text("content").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Profile Comments - user-to-user comments/reviews
export const profileComments = pgTable("profile_comments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  profileUserId: varchar("profile_user_id").notNull().references(() => users.id, { onDelete: "cascade" }), // Whose profile
  authorId: varchar("author_id").notNull().references(() => users.id, { onDelete: "cascade" }), // Who wrote it
  
  content: text("content").notNull(),
  rating: integer("rating"), // Optional 1-5 stars
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Study Sources - file uploads for educational materials
export const studySources = pgTable("study_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  authorId: varchar("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  scopeId: varchar("scope_id").references(() => scopes.id), // null for public scope
  
  // File information
  fileName: text("file_name").notNull(), // Original filename
  fileUrl: text("file_url").notNull(), // Storage URL
  fileSize: integer("file_size"), // Size in bytes
  fileType: text("file_type"), // MIME type
  
  // Metadata
  subject: text("subject").notNull(), // e.g., "Math", "Physics"
  title: text("title"), // Optional custom title
  description: text("description"), // Optional description
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Friendships - user-to-user friend connections
export const friendships = pgTable("friendships", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  user1Id: varchar("user1_id").notNull().references(() => users.id, { onDelete: "cascade" }), // Lower ID always goes here
  user2Id: varchar("user2_id").notNull().references(() => users.id, { onDelete: "cascade" }), // Higher ID always goes here
  initiatorId: varchar("initiator_id").notNull().references(() => users.id, { onDelete: "cascade" }), // Who sent the request
  status: friendStatusEnum("status").notNull().default("pending"),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  uniqueFriendship: unique().on(table.user1Id, table.user2Id),
}));

// Chat Messages - direct messages between friends
export const chatMessages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  senderId: varchar("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  receiverId: varchar("receiver_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  content: text("content").notNull(),
  isRead: boolean("is_read").notNull().default(false),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Content Violations - AI-detected or user-reported violations
export const contentViolations = pgTable("content_violations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  contentType: text("content_type").notNull(), // 'post', 'chat_message', 'profile_comment', etc.
  contentId: varchar("content_id").notNull(), // ID of the violating content
  authorId: varchar("author_id").notNull().references(() => users.id, { onDelete: "cascade" }), // Who created the violating content
  
  violationType: violationTypeEnum("violation_type").notNull(),
  severity: violationSeverityEnum("severity").notNull(),
  detectedBy: detectionSourceEnum("detected_by").notNull(),
  aiConfidence: real("ai_confidence"), // 0-1 scale, null if not AI-detected
  aiReasoning: text("ai_reasoning"), // AI explanation of why it's a violation
  
  reportedById: varchar("reported_by_id").references(() => users.id), // If user-reported
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// User Punishments - automatic punishments based on violations
export const userPunishments = pgTable("user_punishments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  violationId: varchar("violation_id").references(() => contentViolations.id, { onDelete: "set null" }),
  
  punishmentType: punishmentTypeEnum("punishment_type").notNull(),
  credibilityPenalty: real("credibility_penalty").notNull().default(0), // Amount credibility reduced
  banUntil: timestamp("ban_until"), // Null if not a ban, otherwise when ban expires
  notes: text("notes"), // Admin notes or automated reasoning
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
});


// Relations
export const usersRelations = relations(users, ({ many }) => ({
  posts: many(posts),
  digitalKeys: many(digitalKeys),
  events: many(events),
  eventRsvps: many(eventRsvps),
  teacherReviews: many(teacherReviews),
  profileComments: many(profileComments, { relationName: "profileComments" }),
  authoredComments: many(profileComments, { relationName: "authoredComments" }),
}));

export const scopesRelations = relations(scopes, ({ many }) => ({
  digitalKeys: many(digitalKeys),
  posts: many(posts),
  events: many(events),
  schedules: many(schedules),
}));

export const digitalKeysRelations = relations(digitalKeys, ({ one }) => ({
  user: one(users, {
    fields: [digitalKeys.userId],
    references: [users.id],
  }),
  scope: one(scopes, {
    fields: [digitalKeys.scopeId],
    references: [scopes.id],
  }),
}));

export const postsRelations = relations(posts, ({ one, many }) => ({
  author: one(users, {
    fields: [posts.authorId],
    references: [users.id],
  }),
  scope: one(scopes, {
    fields: [posts.scopeId],
    references: [scopes.id],
  }),
  reactions: many(postReactions),
}));

export const postReactionsRelations = relations(postReactions, ({ one }) => ({
  post: one(posts, {
    fields: [postReactions.postId],
    references: [posts.id],
  }),
  user: one(users, {
    fields: [postReactions.userId],
    references: [users.id],
  }),
}));

export const eventsRelations = relations(events, ({ one, many }) => ({
  createdBy: one(users, {
    fields: [events.createdById],
    references: [users.id],
  }),
  scope: one(scopes, {
    fields: [events.scopeId],
    references: [scopes.id],
  }),
  rsvps: many(eventRsvps),
}));

export const eventRsvpsRelations = relations(eventRsvps, ({ one }) => ({
  event: one(events, {
    fields: [eventRsvps.eventId],
    references: [events.id],
  }),
  user: one(users, {
    fields: [eventRsvps.userId],
    references: [users.id],
  }),
}));

export const schedulesRelations = relations(schedules, ({ one }) => ({
  scope: one(scopes, {
    fields: [schedules.scopeId],
    references: [scopes.id],
  }),
}));

export const teachersRelations = relations(teachers, ({ one, many }) => ({
  user: one(users, {
    fields: [teachers.userId],
    references: [users.id],
  }),
  reviews: many(teacherReviews),
}));

export const teacherReviewsRelations = relations(teacherReviews, ({ one }) => ({
  teacher: one(teachers, {
    fields: [teacherReviews.teacherId],
    references: [teachers.id],
  }),
  student: one(users, {
    fields: [teacherReviews.studentId],
    references: [users.id],
  }),
  moderatedBy: one(users, {
    fields: [teacherReviews.moderatedById],
    references: [users.id],
  }),
}));

export const profileCommentsRelations = relations(profileComments, ({ one }) => ({
  profileUser: one(users, {
    fields: [profileComments.profileUserId],
    references: [users.id],
    relationName: "profileComments",
  }),
  author: one(users, {
    fields: [profileComments.authorId],
    references: [users.id],
    relationName: "authoredComments",
  }),
}));

export const reportsRelations = relations(reports, ({ one }) => ({
  reporter: one(users, {
    fields: [reports.reporterId],
    references: [users.id],
    relationName: "reportsMade",
  }),
  reportedUser: one(users, {
    fields: [reports.reportedUserId],
    references: [users.id],
    relationName: "reportsReceived",
  }),
  reportedPost: one(posts, {
    fields: [reports.reportedPostId],
    references: [posts.id],
  }),
  reportedEvent: one(events, {
    fields: [reports.reportedEventId],
    references: [events.id],
  }),
  reportedStudySource: one(studySources, {
    fields: [reports.reportedStudySourceId],
    references: [studySources.id],
  }),
  resolvedBy: one(users, {
    fields: [reports.resolvedById],
    references: [users.id],
    relationName: "reportsResolved",
  }),
}));

// Insert schemas
export const insertUserSchema = createInsertSchema(users)
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    credibilityScore: true,
    reputationScore: true,
    accountStatus: true,
    isSpecialAdmin: true, // Only set programmatically for special admins
    isParliamentMember: true, // Only admins can set this
    name: true, // Derived from username, not provided by user
    role: true, // Auto-set to student
    grade: true, // Set from adminStudentId lookup
    className: true, // Set from adminStudentId lookup
  })
  .extend({
    username: z.string().trim().min(1, "Username is required"),
    studentId: z.string().trim().min(1, "Student ID is required"),
    email: z.string().trim().email("Valid email is required"),
    password: z.string().min(8, "Password must be at least 8 characters"),
    phone: z.string().trim().optional(),
  });

export const insertScopeSchema = createInsertSchema(scopes).omit({
  id: true,
  createdAt: true,
}).extend({
  accessCode: z.string().optional().nullable(), // Optional for public scopes
});

export const insertDigitalKeySchema = createInsertSchema(digitalKeys).omit({
  id: true,
  unlockedAt: true,
});

export const insertAdminSuccessionSchema = createInsertSchema(adminSuccessions).omit({
  id: true,
  handoverDate: true,
});

export const insertAdminStudentIdSchema = createInsertSchema(adminStudentIds)
  .omit({
    id: true,
    createdAt: true,
    isAssigned: true,
    assignedToUserId: true,
    assignedAt: true,
    studentId: true, // Auto-generated, not provided by admin
  })
  .extend({
    username: z.string()
      .trim()
      .min(1, "Username is required")
      .regex(
        /^[A-Za-z.,-]+(\s[A-Za-z.,-]+){0,4}$/,
        "Username must contain 1-5 names with only letters, periods, hyphens, commas, and single spaces between names"
      ),
    grade: z.number().int().min(1).max(6),
    className: z.string().trim().toUpperCase().regex(/^[A-E]$/, "Class must be a letter A-E"),
  });

export const insertPostSchema = createInsertSchema(posts)
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    credibilityRating: true,
    likesCount: true,
    commentsCount: true,
  })
  .extend({
    content: z.string().trim().min(1, "Content is required").max(4000, "Content must not exceed 4000 characters"),
  });

export const insertEventSchema = createInsertSchema(events)
  .omit({
    id: true,
    createdAt: true,
  })
  .extend({
    description: z.string().trim().min(1, "Description is required").max(4000, "Description must not exceed 4000 characters"),
  });

export const insertEventRsvpSchema = createInsertSchema(eventRsvps).omit({
  id: true,
  rsvpedAt: true,
});

export const insertScheduleSchema = createInsertSchema(schedules).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTeacherSchema = createInsertSchema(teachers).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTeacherReviewSchema = createInsertSchema(teacherReviews)
  .omit({
    id: true,
    createdAt: true,
    isModerated: true,
    moderatedById: true,
  })
  .extend({
    rating: z.number().int().min(1, "Rating must be at least 1").max(5, "Rating must be at most 5"),
    comment: z.string().trim().optional(),
  });

export const insertTeacherFeedbackSchema = createInsertSchema(teacherFeedback)
  .omit({
    id: true,
    createdAt: true,
  })
  .extend({
    clarity: z.number().int().min(1).max(5),
    instruction: z.number().int().min(1).max(5),
    communication: z.number().int().min(1).max(5),
    patience: z.number().int().min(1).max(5),
    motivation: z.number().int().min(1).max(5),
    improvement: z.number().int().min(1).max(5),
    notes: z.string().trim().optional(),
  });

export const insertPostCommentSchema = createInsertSchema(postComments).omit({
  id: true,
  createdAt: true,
}).extend({
  content: z.string().trim().min(1, "Comment is required").max(1000, "Comment must not exceed 1000 characters"),
});

export const insertEventCommentSchema = createInsertSchema(eventComments).omit({
  id: true,
  createdAt: true,
}).extend({
  content: z.string().trim().min(1, "Comment is required").max(1000, "Comment must not exceed 1000 characters"),
});

export const insertProfileCommentSchema = createInsertSchema(profileComments).omit({
  id: true,
  createdAt: true,
});

export const insertStudySourceSchema = createInsertSchema(studySources).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  fileName: z.string().trim().min(1, "File name is required"),
  fileUrl: z.string().trim().min(1, "File URL is required"),
  subject: z.string().trim().min(1, "Subject is required"),
  title: z.string().trim().optional(),
  description: z.string().trim().max(1000, "Description must not exceed 1000 characters").optional(),
});


// Types
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

export type InsertScope = z.infer<typeof insertScopeSchema>;
export type Scope = typeof scopes.$inferSelect;

export type InsertDigitalKey = z.infer<typeof insertDigitalKeySchema>;
export type DigitalKey = typeof digitalKeys.$inferSelect;

export type InsertAdminSuccession = z.infer<typeof insertAdminSuccessionSchema>;
export type AdminSuccession = typeof adminSuccessions.$inferSelect;

export type InsertAdminStudentId = z.infer<typeof insertAdminStudentIdSchema>;
export type AdminStudentId = typeof adminStudentIds.$inferSelect;

export const insertPostReactionSchema = createInsertSchema(postReactions).omit({
  id: true,
  createdAt: true,
});

export const insertPostAccuracyRatingSchema = createInsertSchema(postAccuracyRatings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  rating: z.number().int().min(1).max(5).default(3),
});

export type InsertPost = z.infer<typeof insertPostSchema>;
export type Post = typeof posts.$inferSelect;

export type InsertPostReaction = z.infer<typeof insertPostReactionSchema>;
export type PostReaction = typeof postReactions.$inferSelect;

export type InsertPostAccuracyRating = z.infer<typeof insertPostAccuracyRatingSchema>;
export type PostAccuracyRating = typeof postAccuracyRatings.$inferSelect;

export type InsertEvent = z.infer<typeof insertEventSchema>;
export type Event = typeof events.$inferSelect;

export type InsertEventRsvp = z.infer<typeof insertEventRsvpSchema>;
export type EventRsvp = typeof eventRsvps.$inferSelect;

export type InsertSchedule = z.infer<typeof insertScheduleSchema>;
export type Schedule = typeof schedules.$inferSelect;

export type InsertTeacher = z.infer<typeof insertTeacherSchema>;
export type Teacher = typeof teachers.$inferSelect;

export type InsertTeacherReview = z.infer<typeof insertTeacherReviewSchema>;
export type TeacherReview = typeof teacherReviews.$inferSelect;

export type InsertTeacherFeedback = z.infer<typeof insertTeacherFeedbackSchema>;
export type TeacherFeedback = typeof teacherFeedback.$inferSelect;

export type InsertPostComment = z.infer<typeof insertPostCommentSchema>;
export type PostComment = typeof postComments.$inferSelect;

export type InsertEventComment = z.infer<typeof insertEventCommentSchema>;
export type EventComment = typeof eventComments.$inferSelect;

export type InsertProfileComment = z.infer<typeof insertProfileCommentSchema>;
export type ProfileComment = typeof profileComments.$inferSelect;

export type InsertStudySource = z.infer<typeof insertStudySourceSchema>;
export type StudySource = typeof studySources.$inferSelect;

export const insertSettingSchema = createInsertSchema(settings).omit({
  id: true,
  updatedAt: true,
});

export type InsertSetting = z.infer<typeof insertSettingSchema>;
export type Setting = typeof settings.$inferSelect;

export const insertPasswordResetTokenSchema = createInsertSchema(passwordResetTokens).omit({
  id: true,
  createdAt: true,
});

export type InsertPasswordResetToken = z.infer<typeof insertPasswordResetTokenSchema>;
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;

export const insertFailedLoginAttemptSchema = createInsertSchema(failedLoginAttempts).omit({
  id: true,
  lastAttemptAt: true,
});

export type InsertFailedLoginAttempt = z.infer<typeof insertFailedLoginAttemptSchema>;
export type FailedLoginAttempt = typeof failedLoginAttempts.$inferSelect;

export const insertRememberMeTokenSchema = createInsertSchema(rememberMeTokens).omit({
  id: true,
  createdAt: true,
  lastUsedAt: true,
});

export type InsertRememberMeToken = z.infer<typeof insertRememberMeTokenSchema>;
export type RememberMeToken = typeof rememberMeTokens.$inferSelect;

export const insertFriendshipSchema = createInsertSchema(friendships).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertFriendship = z.infer<typeof insertFriendshipSchema>;
export type Friendship = typeof friendships.$inferSelect;

export const insertChatMessageSchema = createInsertSchema(chatMessages).omit({
  id: true,
  createdAt: true,
  isRead: true,
}).extend({
  content: z.string().trim().min(1, "Message cannot be empty").max(2000, "Message must not exceed 2000 characters"),
});

export type InsertChatMessage = z.infer<typeof insertChatMessageSchema>;
export type ChatMessage = typeof chatMessages.$inferSelect;

export const insertContentViolationSchema = createInsertSchema(contentViolations).omit({
  id: true,
  createdAt: true,
});

export type InsertContentViolation = z.infer<typeof insertContentViolationSchema>;
export type ContentViolation = typeof contentViolations.$inferSelect;

export const insertUserPunishmentSchema = createInsertSchema(userPunishments).omit({
  id: true,
  createdAt: true,
});

export type InsertUserPunishment = z.infer<typeof insertUserPunishmentSchema>;
export type UserPunishment = typeof userPunishments.$inferSelect;

// Report schema and types
export const insertReportSchema = createInsertSchema(reports).omit({
  id: true,
  createdAt: true,
  resolvedAt: true,
  resolvedById: true,
  resolutionNotes: true,
  status: true,
}).extend({
  reason: z.string().trim().min(5, "Reason must be at least 5 characters").max(500, "Reason must not exceed 500 characters"),
});

export type InsertReport = z.infer<typeof insertReportSchema>;
export type Report = typeof reports.$inferSelect;

// Session table for connect-pg-simple (persistent sessions)
export const sessions = pgTable("session", {
  sid: varchar("sid").primaryKey(),
  sess: json("sess").notNull(),
  expire: timestamp("expire", { precision: 6 }).notNull(),
});

export type Complaint = typeof complaints.$inferSelect;
export type ComplaintStatus = (typeof complaintStatusEnum.enumValues)[number];
export type ComplaintCategory = (typeof complaintCategoryEnum.enumValues)[number];
