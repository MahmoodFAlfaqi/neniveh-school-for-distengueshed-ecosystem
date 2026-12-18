import type { Express, Request, Response, NextFunction, RequestHandler } from "express";
import crypto from "crypto";
import { isIP } from "net";
import { z } from "zod";
import { storage } from "./storage";
import { complaintCategoryEnum, complaintStatusEnum } from "@shared/schema";

/*
 * Anonymous complaints, no account needed.
 *
 * Bots are filtered without asking anyone for anything:
 *  1. Proof of work: the browser must find a number whose SHA-256 (with a server-signed
 *     challenge) starts with POW_BITS zero bits. Takes a phone a second or two, and makes
 *     mass posting expensive.
 *  2. The challenge is signed, single-use, expires, and must be at least MIN_FILL_MS old
 *     (people take time to write; scripts post instantly).
 *  3. A hidden "website" field that people never see but form-filling bots fill in.
 *  4. Basic content checks (length, links, junk characters).
 *  5. Per-IP rate limits on the endpoints.
 *
 * One complaint per sender: we keep an HMAC of the IP (IPv6 by its /64 network, since one
 * device can rotate through many addresses inside it), never the IP itself. An admin can reset
 * the limit: that clears the stored hashes, so everyone who already sent one may send one more,
 * and everyone else still gets exactly one.
 */

export const POW_BITS = 19;
const MIN_FILL_MS = 4_000;
const CHALLENGE_TTL_MS = 2 * 60 * 60 * 1000;

export const SITE_MODES = ["complaints", "open"] as const;
export type SiteMode = (typeof SITE_MODES)[number];

// ---------- secret ----------

let secretPromise: Promise<Buffer> | null = null;

// A random key made on first use and kept in the settings table, so hashes survive restarts
// and don't depend on SESSION_SECRET (which has a public fallback in this repo).
function getSecret(): Promise<Buffer> {
  if (!secretPromise) {
    secretPromise = (async () => {
      // If another instance wrote first, its value wins
      const stored = await storage.setSettingIfMissing("complaintSecret", crypto.randomBytes(32).toString("hex"));
      return Buffer.from(stored, "hex");
    })().catch((error) => {
      secretPromise = null;
      throw error;
    });
  }
  return secretPromise;
}

function hmac(secret: Buffer, value: string) {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}

// ---------- IP handling ----------

export function senderKey(rawIp: string | undefined): string {
  let ip = (rawIp || "").trim();
  if (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  if (isIP(ip) === 6) {
    // Expand and keep the first 4 groups (the /64 network)
    const [head, tail = ""] = ip.split("::");
    const headParts = head ? head.split(":") : [];
    const tailParts = tail ? tail.split(":") : [];
    const missing = 8 - headParts.length - tailParts.length;
    const groups = ip.includes("::") ? [...headParts, ...Array(Math.max(missing, 0)).fill("0"), ...tailParts] : headParts;
    return "v6:" + groups.slice(0, 4).map((g) => parseInt(g || "0", 16).toString(16)).join(":");
  }
  return "v4:" + (ip || "unknown");
}

/** Keyed hash of the sender's IP for one purpose; hashes for different purposes can't be linked */
export async function senderHash(req: Request, purpose: string) {
  return hmac(await getSecret(), `${purpose}:${senderKey(req.ip)}`);
}

function ipHashFor(req: Request) {
  return senderHash(req, "complaint-ip");
}

// ---------- rate limiting (in memory, per instance) ----------

export function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 10_000) {
      hits.forEach((v, k) => {
        if (v.resetAt <= now) hits.delete(k);
      });
    }
    const key = senderKey(req.ip);
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count++;
    if (entry.count > max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({ message: "Too many requests. Please wait a few minutes and try again." });
    }
    next();
  };
}

// ---------- proof of work ----------

const usedChallenges = new Map<string, number>(); // nonce -> expiry

function leadingZeroBits(buf: Buffer) {
  let bits = 0;
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i];
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

export async function issueChallenge() {
  const payload = Buffer.from(JSON.stringify({ n: crypto.randomBytes(12).toString("base64url"), t: Date.now() })).toString("base64url");
  return `${payload}.${hmac(await getSecret(), "complaint-challenge:" + payload)}`;
}

type ChallengeCheck = { ok: true; nonce: string } | { ok: false; message: string };

export async function checkChallenge(challenge: string, solution: string): Promise<ChallengeCheck> {
  const bad = { ok: false as const, message: "The security check failed. Please reload the page and try again." };
  const [payload, sig] = challenge.split(".");
  if (!payload || !sig) return bad;
  const expected = hmac(await getSecret(), "complaint-challenge:" + payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return bad;

  let data: { n?: unknown; t?: unknown };
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    return bad;
  }
  if (typeof data.n !== "string" || typeof data.t !== "number") return bad;

  const age = Date.now() - data.t;
  if (age < MIN_FILL_MS) return { ok: false, message: "That was very fast. Please take a moment to check what you wrote, then send it again." };
  if (age > CHALLENGE_TTL_MS) return { ok: false, message: "This form has expired. Please reload the page and try again." };
  if (usedChallenges.has(data.n)) return bad;

  if (!/^\d{1,12}$/.test(solution)) return bad;
  const digest = crypto.createHash("sha256").update(`${challenge}:${solution}`).digest();
  if (leadingZeroBits(digest) < POW_BITS) return bad;

  return { ok: true, nonce: data.n };
}

export function markChallengeUsed(nonce: string) {
  const now = Date.now();
  usedChallenges.forEach((expiry, key) => {
    if (expiry <= now) usedChallenges.delete(key);
  });
  usedChallenges.set(nonce, now + CHALLENGE_TTL_MS);
}

// ---------- content checks ----------

const complaintSchema = z.object({
  category: z.enum(complaintCategoryEnum.enumValues),
  subject: z.string().trim().max(120, "Keep the subject under 120 characters").optional().default(""),
  message: z
    .string()
    .trim()
    .min(20, "Please describe the problem in at least 20 characters")
    .max(4000, "Please keep it under 4000 characters"),
  grade: z.coerce.number().int().min(1).max(6).nullable().optional(),
  challenge: z.string().max(400),
  solution: z.string().max(20),
  website: z.string().max(500).optional(), // honeypot: must stay empty
});

// Built with RegExp() because the tsconfig target predates the `u` flag (Node supports it fine)
const LETTER = new RegExp("\\p{L}", "gu");
const REPEATED = new RegExp("(.)\\1{14,}", "u");

function looksLikeJunk(text: string): string | null {
  const links = text.match(/https?:\/\/|www\./gi)?.length ?? 0;
  if (links > 2) return "Please don't include more than 2 links.";
  const letters = text.match(LETTER)?.length ?? 0;
  if (letters < text.replace(/\s/g, "").length * 0.5) return "Please write your complaint in words.";
  if (REPEATED.test(text)) return "Please remove the repeated characters.";
  return null;
}

// ---------- site mode ----------

export async function getSiteMode(): Promise<SiteMode> {
  const stored = (await storage.getSetting("siteMode"))?.value;
  if (stored === "open" || stored === "complaints") return stored;
  return process.env.SITE_MODE === "open" ? "open" : "complaints";
}

/**
 * While the site waits for the principal's approval, sign-in/sign-up is refused unless `allowed`
 * says this person may come in anyway (teachers, Parliament members).
 */
export function allowWhileWaiting(allowed: (req: Request) => Promise<boolean>): RequestHandler {
  return async (req, res, next) => {
    try {
      if ((await getSiteMode()) === "complaints" && !(await allowed(req))) {
        return res.status(403).json({ message: "Accounts are not open yet. The site is waiting for the principal's approval." });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

// ---------- routes ----------

type Guards = {
  requireAdmin: RequestHandler;
  requireOwner: RequestHandler;
};

// Admins and Student Parliament members can read complaints; only admins change them
async function requireComplaintReader(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.session.userId) return res.status(401).json({ message: "Authentication required" });
    const user = await storage.getUser(req.session.userId);
    if (!user || !(user.role === "admin" || (user.isParliamentMember && user.accountStatus !== "suspended"))) {
      return res.status(403).json({ message: "Only admins and Student Parliament members can read complaints" });
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function registerComplaintRoutes(app: Express, { requireAdmin, requireOwner }: Guards) {
  app.get("/api/site", async (_req, res) => {
    try {
      res.json({ mode: await getSiteMode() });
    } catch (error) {
      console.error("Failed to read site mode:", error);
      res.json({ mode: "complaints" });
    }
  });

  app.put("/api/admin/site-mode", requireOwner, async (req, res) => {
    const mode = req.body?.mode;
    if (!SITE_MODES.includes(mode)) {
      return res.status(400).json({ message: "Mode must be 'complaints' or 'open'" });
    }
    try {
      await storage.setSetting("siteMode", mode);
      res.json({ mode });
    } catch (error) {
      console.error("Failed to change site mode:", error);
      res.status(500).json({ message: "Failed to change site mode" });
    }
  });

  // Lets an admin confirm the server sees each visitor's real IP (see TRUST_PROXY_HOPS)
  app.get("/api/admin/ip-check", requireAdmin, (req, res) => {
    res.json({
      seenAs: req.ip,
      groupedAs: senderKey(req.ip),
      forwardedFor: req.headers["x-forwarded-for"] ?? null,
      hint: "seenAs should be your own public IP. If it is a private/proxy address, raise TRUST_PROXY_HOPS by 1.",
    });
  });

  // Whether this sender has already sent one, plus a fresh challenge if not
  app.get("/api/complaints/challenge", rateLimit(30, 10 * 60 * 1000), async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      if (await storage.hasComplaintFromIp(await ipHashFor(req))) {
        return res.json({ alreadySent: true });
      }
      res.json({ alreadySent: false, challenge: await issueChallenge(), bits: POW_BITS, minFillMs: MIN_FILL_MS });
    } catch (error) {
      console.error("Complaint challenge error:", error);
      res.status(500).json({ message: "Couldn't load the form. Please try again." });
    }
  });

  app.post("/api/complaints", rateLimit(10, 10 * 60 * 1000), async (req, res) => {
    try {
      const parsed = complaintSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Please check the form" });
      }
      const body = parsed.data;

      // Bots that fill every field get a quiet "thanks" so they learn nothing
      if (body.website) {
        return res.json({ message: "Complaint received" });
      }

      const check = await checkChallenge(body.challenge, body.solution);
      if (!check.ok) return res.status(400).json({ message: check.message });

      const junk = looksLikeJunk(body.message) || (body.subject ? looksLikeJunk(body.subject + " " + body.message) : null);
      if (junk) return res.status(400).json({ message: junk });

      markChallengeUsed(check.nonce);

      const created = await storage.createComplaint({
        category: body.category,
        subject: body.subject || null,
        message: body.message,
        grade: body.grade ?? null,
        ipHash: await ipHashFor(req),
      });
      if (!created) {
        return res.status(409).json({ message: "A complaint has already been sent from this network. Only one is accepted per connection." });
      }
      res.status(201).json({ message: "Complaint received" });
    } catch (error) {
      console.error("Complaint submit error:", error);
      res.status(500).json({ message: "Couldn't send your complaint. Please try again." });
    }
  });

  app.get("/api/complaints", requireComplaintReader, async (_req, res) => {
    try {
      res.json(await storage.getComplaints());
    } catch (error) {
      console.error("Failed to list complaints:", error);
      res.status(500).json({ message: "Failed to load complaints" });
    }
  });

  app.patch("/api/complaints/:id", requireAdmin, async (req, res) => {
    const schema = z.object({
      status: z.enum(complaintStatusEnum.enumValues).optional(),
      adminNotes: z.string().trim().max(2000).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid update" });
    try {
      const updated = await storage.updateComplaint(req.params.id, {
        ...parsed.data,
        adminNotes: parsed.data.adminNotes === "" ? null : parsed.data.adminNotes,
      });
      if (!updated) return res.status(404).json({ message: "Complaint not found" });
      const { ipHash, ...rest } = updated;
      res.json(rest);
    } catch (error) {
      console.error("Failed to update complaint:", error);
      res.status(500).json({ message: "Failed to update complaint" });
    }
  });

  // Lets everyone who already sent a complaint send one more. Complaints are kept.
  app.post("/api/admin/complaints/reset-limit", requireAdmin, async (_req, res) => {
    try {
      const released = await storage.releaseComplaintSenders();
      console.log(`[COMPLAINTS] Limit reset by an admin: ${released} sender(s) can send again`);
      res.json({ released });
    } catch (error) {
      console.error("Failed to reset the complaint limit:", error);
      res.status(500).json({ message: "Failed to reset the complaint limit" });
    }
  });

  // Deleting also lets that network send a new one (useful when a whole school shares one IP)
  app.delete("/api/complaints/:id", requireAdmin, async (req, res) => {
    try {
      if (!(await storage.deleteComplaint(req.params.id))) {
        return res.status(404).json({ message: "Complaint not found" });
      }
      res.json({ message: "Complaint deleted" });
    } catch (error) {
      console.error("Failed to delete complaint:", error);
      res.status(500).json({ message: "Failed to delete complaint" });
    }
  });
}
