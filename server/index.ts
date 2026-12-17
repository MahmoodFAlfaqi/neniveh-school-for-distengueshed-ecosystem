import crypto from "crypto";
import express, { type Request, Response, NextFunction } from "express";
import session from "express-session";
import cookieParser from "cookie-parser";
import connectPgSimple from "connect-pg-simple";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { seedAdminAccounts } from "./seed-admins";
import { resetOwnerPasswordFromEnv } from "./owner-reset";
import { seedScopes } from "./seed-scopes";
import { storage } from "./storage";
import { pool } from "./db";
import { testEmailConnection } from "./email";
import { ensureSchema } from "./ensure-schema";

const app = express();

// Trust proxy - Required for secure cookies to work in production behind Replit's proxy
// Number of proxies in front of the app. The one-complaint-per-IP rule depends on this being
// right: too low and everyone shares the proxy's IP, too high and people can fake their IP.
// Check with GET /api/admin/ip-check after deploying.
app.set('trust proxy', Number.parseInt(process.env.TRUST_PROXY_HOPS || "1", 10) || 1);

// Sessions must be signed with a secret only the server knows. A built-in fallback would be
// public (this repository is open source), so production refuses to start without one.
const isProduction = process.env.NODE_ENV === "production";
if (isProduction && !process.env.SESSION_SECRET) {
  console.error("[SECURITY] SESSION_SECRET is not set. Set it in the host's environment settings (a long random value). Refusing to start.");
  process.exit(1);
}
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");

// Basic security headers for every response
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  if (isProduction) {
    res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }
  next();
});

// Cookie parser middleware (for remember-me tokens)
app.use(cookieParser());

// PostgreSQL session store for persistent sessions across server restarts
const PgSession = connectPgSimple(session);

// Session configuration with PostgreSQL store
app.use(
  session({
    store: new PgSession({
      pool: pool,
      tableName: "session",
      createTableIfMissing: true,
    }),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days (extended from 7)
    },
  })
);

// Remember-me token middleware (automatically restore sessions)
app.use(async (req, res, next) => {
  // Skip if already authenticated
  if (req.session.userId) {
    return next();
  }

  // Check for remember-me token
  const token = req.cookies?.remember_token;
  if (!token) {
    return next();
  }

  try {
    const tokenRecord = await storage.getRememberMeToken(token);
    
    if (!tokenRecord) {
      // Invalid token, clear cookie
      res.clearCookie('remember_token');
      return next();
    }

    // Check if token is expired
    if (new Date() > tokenRecord.expiresAt) {
      // Expired, delete from database and clear cookie
      await storage.deleteRememberMeToken(token);
      res.clearCookie('remember_token');
      return next();
    }

    // Valid token - restore session
    req.session.userId = tokenRecord.userId;
    
    try {
      // Update last used time and extend expiration (both in DB and cookie)
      await storage.updateRememberMeTokenActivity(tokenRecord.id);
      
      // Refresh the cookie with new expiration (7 days from now)
      res.cookie('remember_token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
        sameSite: 'lax'
      });
    } catch (updateError) {
      // If update fails, clear the cookie to avoid state divergence
      console.error("Failed to update remember-me token activity:", updateError);
      res.clearCookie('remember_token');
      await storage.deleteRememberMeToken(token);
    }
    
    next();
  } catch (error) {
    console.error("Remember-me token validation error:", error);
    next();
  }
});

// Extend Express session type
declare module "express-session" {
  interface SessionData {
    userId?: string;
    isVisitor?: boolean;
    visitorData?: {
      username: string;
      name: string;
      role: string;
    };
  }
}

declare module 'http' {
  interface IncomingMessage {
    rawBody: unknown
  }
}
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  // Test email configuration on startup
  const emailConfigured = await testEmailConnection();
  if (!emailConfigured) {
    console.warn("[STARTUP] Email functionality is disabled - password reset emails will not be sent");
  }

  // Add new columns/tables before anything queries them
  await ensureSchema();

  const server = await registerRoutes(app);

  // Automatically seed admin accounts and scopes on startup
  await seedAdminAccounts();
  await resetOwnerPasswordFromEnv();
  await seedScopes();

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, () => {
    log(`serving on port ${port}`);
  });
})();
