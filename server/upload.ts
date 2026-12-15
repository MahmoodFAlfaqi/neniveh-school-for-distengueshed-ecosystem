import multer from "multer";
import path from "path";
import crypto from "crypto";
import { promises as fs } from "fs";
import type { Request, Response, NextFunction, RequestHandler } from "express";

export const UPLOAD_DIR = path.join(process.cwd(), "uploads");

async function ensureUploadDir() {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
}
ensureUploadDir().catch((error) => console.error("Failed to create uploads directory:", error));

/*
 * Upload safety
 * - The browser's claimed file type and the original file name are never trusted.
 * - Each file is checked by its first bytes ("magic bytes"), and its ending is chosen from
 *   the fixed list below. Anything else is deleted and refused.
 * - Files are served with a fixed type, "nosniff", and as downloads unless they are pictures.
 */
type FileKind = { ext: string; mime: string; mediaType: "image" | "document" };

const KINDS = {
  jpg: { ext: ".jpg", mime: "image/jpeg", mediaType: "image" },
  png: { ext: ".png", mime: "image/png", mediaType: "image" },
  gif: { ext: ".gif", mime: "image/gif", mediaType: "image" },
  webp: { ext: ".webp", mime: "image/webp", mediaType: "image" },
  pdf: { ext: ".pdf", mime: "application/pdf", mediaType: "document" },
  doc: { ext: ".doc", mime: "application/msword", mediaType: "document" },
  docx: {
    ext: ".docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    mediaType: "document",
  },
} satisfies Record<string, FileKind>;

// File endings the server will ever serve from /uploads, with the type it sends.
// ".jpeg" is kept for files uploaded before this check existed.
const SERVED_TYPES: Record<string, FileKind> = {
  ".jpg": KINDS.jpg,
  ".jpeg": KINDS.jpg,
  ".png": KINDS.png,
  ".gif": KINDS.gif,
  ".webp": KINDS.webp,
  ".pdf": KINDS.pdf,
  ".doc": KINDS.doc,
  ".docx": KINDS.docx,
};

const ALLOWED_CLAIMED_MIMES = new Set<string>(Object.values(KINDS).map((k) => k.mime));

function startsWith(buf: Buffer, bytes: number[], offset = 0) {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

/** Work out what a file really is from its contents. Returns null if it is not an allowed type. */
export function detectFileKind(buf: Buffer): FileKind | null {
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return KINDS.jpg;
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return KINDS.png;
  const head6 = buf.subarray(0, 6).toString("latin1");
  if (head6 === "GIF87a" || head6 === "GIF89a") return KINDS.gif;
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return KINDS.webp;
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return KINDS.pdf;
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return KINDS.doc;
  // A .docx is a zip file that contains word/document.xml
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) && buf.includes("word/document.xml", 0, "latin1")) return KINDS.docx;
  return null;
}

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureUploadDir().then(() => cb(null, UPLOAD_DIR), (error) => cb(error, UPLOAD_DIR));
  },
  filename: (_req, file, cb) => {
    // Temporary name; the real ending is chosen after the contents are checked
    cb(null, `${file.fieldname}-${Date.now()}-${crypto.randomBytes(8).toString("hex")}.tmp`);
  },
});

class UploadRejected extends Error {}

const multerUpload = multer({
  storage: diskStorage,
  fileFilter: (_req, file, cb) => {
    // A quick first check on the claimed type. The real check is on the contents, below.
    if (ALLOWED_CLAIMED_MIMES.has(file.mimetype)) cb(null, true);
    else cb(new UploadRejected("Invalid file type. Only pictures (JPG, PNG, GIF, WebP), PDF and Word files are allowed."));
  },
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB max
    files: 1,
  },
});

async function removeQuietly(filePath: string) {
  try {
    await fs.unlink(filePath);
  } catch {
    // already gone
  }
}

/**
 * Accept one file in `field`, check what it really is, and give it a safe name.
 * Refused files get a clear 400 reply (instead of a dropped connection).
 */
export function uploadSingle(field: string): RequestHandler {
  const parse = multerUpload.single(field);
  return (req: Request, res: Response, next: NextFunction) => {
    parse(req, res, async (err: unknown) => {
      if (err) {
        if (req.file?.path) await removeQuietly(req.file.path);
        if (err instanceof UploadRejected) return res.status(400).json({ message: err.message });
        if (err instanceof multer.MulterError) {
          const message = err.code === "LIMIT_FILE_SIZE" ? "The file is too large (10 MB at most)." : "The upload could not be read.";
          return res.status(400).json({ message });
        }
        return next(err);
      }
      if (!req.file) return next();

      try {
        const contents = await fs.readFile(req.file.path);
        const kind = detectFileKind(contents);
        if (!kind) {
          await removeQuietly(req.file.path);
          return res.status(400).json({ message: "This file's contents don't match an allowed type. Only pictures (JPG, PNG, GIF, WebP), PDF and Word files are allowed." });
        }
        const finalName = req.file.filename.replace(/\.tmp$/, kind.ext);
        const finalPath = path.join(UPLOAD_DIR, finalName);
        await fs.rename(req.file.path, finalPath);
        req.file.filename = finalName;
        req.file.path = finalPath;
        req.file.mimetype = kind.mime;
        next();
      } catch (error) {
        await removeQuietly(req.file.path);
        next(error);
      }
    });
  };
}

// Helper to get media type from mimetype
export function getMediaType(mimetype: string): string {
  if (mimetype.startsWith("image/")) return "image";
  if (mimetype === "application/pdf") return "document";
  if (mimetype.includes("word")) return "document";
  return "file";
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The file name inside uploads/ for a stored "/uploads/..." address, or null if it isn't one. */
export function uploadNameFromUrl(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("/uploads/")) return null;
  const name = url.slice("/uploads/".length);
  if (!SAFE_NAME.test(name) || name.includes("..")) return null;
  return name;
}

/** Delete the stored file behind a "/uploads/..." address (used when its record is deleted). */
export async function deleteUploadedFile(url: string | null | undefined) {
  const name = uploadNameFromUrl(url);
  if (name) await removeQuietly(path.join(UPLOAD_DIR, name));
}

/**
 * Serve one uploaded file. `canSee` decides whether this request may see it
 * (for files that belong to a grade or class).
 */
export function serveUpload(canSee: (req: Request, url: string) => Promise<boolean>): RequestHandler {
  return async (req, res) => {
    const name = req.params.name;
    const ext = path.extname(name || "").toLowerCase();
    const kind = SERVED_TYPES[ext];
    if (!name || !SAFE_NAME.test(name) || name.includes("..") || !kind) {
      return res.status(404).json({ message: "File not found" });
    }
    try {
      if (!(await canSee(req, `/uploads/${name}`))) {
        return res.status(404).json({ message: "File not found" });
      }
      const filePath = path.join(UPLOAD_DIR, name);
      await fs.access(filePath);
      res.setHeader("Content-Type", kind.mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
      res.setHeader("Cache-Control", "private, max-age=3600");
      // Pictures are shown in the page; everything else downloads instead of opening on the site
      res.setHeader("Content-Disposition", `${kind.mediaType === "image" ? "inline" : "attachment"}; filename="${name}"`);
      res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) res.status(404).json({ message: "File not found" });
      });
    } catch {
      res.status(404).json({ message: "File not found" });
    }
  };
}
