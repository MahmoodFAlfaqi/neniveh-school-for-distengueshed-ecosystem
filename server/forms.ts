import type { Express, Request, RequestHandler } from "express";
import { z } from "zod";
import { storage } from "./storage";
import { requireModeration } from "./moderation";
import { formAudienceEnum, formKindEnum, formQuestionTypeEnum, type Form, type FormQuestion, type User } from "@shared/schema";
import { checkChallenge, issueChallenge, markChallengeUsed, rateLimit, senderHash, POW_BITS } from "./complaints";

/*
 * Forms and polls made by admins, teachers and Parliament members.
 *
 * Who can answer is chosen per form:
 *  - "members": signed-in accounts, one answer each.
 *  - "public": visitors too, without an account. They get the same bot check as complaints
 *    (proof of work, minimum fill time, honeypot) and one answer per internet connection,
 *    tracked by a keyed hash of the IP that is different for every form.
 * Required questions and answer types are checked here, so the browser cannot skip them.
 */

const CHOICE_TYPES: string[] = ["single_choice", "multi_choice"];
const MAX_SHORT = 300;
const MAX_LONG = 4000;
const MAX_CHOICE = 200;
const MAX_SCALE_STEPS = 10;

export function canCreateForms(user: User): boolean {
  return user.role === "admin" || user.role === "teacher" || (user.isParliamentMember === true && user.accountStatus !== "suspended");
}

function canManageForm(user: User, form: Form): boolean {
  return user.role === "admin" || form.creatorId === user.id;
}

function isClosed(form: Form, now = new Date()): boolean {
  return !form.isOpen || (form.closesAt !== null && form.closesAt <= now);
}

function formIpHash(req: Request, formId: string) {
  return senderHash(req, `form-ip:${formId}`);
}

type Viewer = { user?: User; isVisitor: boolean };

async function getViewer(req: Request): Promise<Viewer> {
  const user = req.session.userId ? await storage.getUser(req.session.userId) : undefined;
  return { user, isVisitor: !user && !!req.session.isVisitor };
}

async function hasAnswered(req: Request, viewer: Viewer, form: Form): Promise<boolean> {
  if (viewer.user) return storage.hasFormResponse(form.id, viewer.user.id);
  if (form.audience === "public") return storage.hasFormResponseFromIp(form.id, await formIpHash(req, form.id));
  return false;
}

function mayAnswer(viewer: Viewer, form: Form): boolean {
  return !!viewer.user || (viewer.isVisitor && form.audience === "public");
}

/** Shown results: managers always; others if the creator shows them (visitors only for public forms) */
function mayViewResults(viewer: Viewer, form: Form): boolean {
  if (viewer.user && canManageForm(viewer.user, form)) return true;
  return form.showResults && (!!viewer.user || form.audience === "public");
}

// ---------- create / update input ----------

const questionSchema = z.object({
  type: z.enum(formQuestionTypeEnum.enumValues),
  prompt: z.string().trim().min(1, "Every question needs a title").max(500),
  helpText: z.string().trim().max(500).nullish(),
  required: z.boolean().optional(),
  options: z.array(z.string().trim().min(1).max(MAX_CHOICE)).max(50).optional(),
  columns: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  allowOther: z.boolean().optional(),
  scaleMin: z.number().int().optional(),
  scaleMax: z.number().int().optional(),
  scaleLowLabel: z.string().trim().max(60).nullish(),
  scaleHighLabel: z.string().trim().max(60).nullish(),
});

const createSchema = z.object({
  title: z.string().trim().min(1, "Give the form a title").max(200),
  description: z.string().trim().max(2000).nullish(),
  kind: z.enum(formKindEnum.enumValues).optional(),
  audience: z.enum(formAudienceEnum.enumValues).optional(),
  isMandatory: z.boolean().optional(),
  isAnonymous: z.boolean().optional(),
  showResults: z.boolean().optional(),
  allowEdits: z.boolean().optional(),
  confirmationMessage: z.string().trim().max(1000).nullish(),
  closesAt: z.string().datetime().nullish(),
  questions: z.array(questionSchema).min(1, "Add at least one question").max(100),
});

const updateSchema = z.object({
  isOpen: z.boolean().optional(),
  showResults: z.boolean().optional(),
  isMandatory: z.boolean().optional(),
  allowEdits: z.boolean().optional(),
  closesAt: z.string().datetime().nullable().optional(),
});

type DraftQuestion = z.infer<typeof questionSchema>;

function checkQuestions(kind: "form" | "poll", questions: DraftQuestion[]): string | null {
  const answerable = questions.filter((q) => q.type !== "page");
  if (answerable.length === 0) return "Add at least one question (a page break alone is not enough)";

  if (kind === "poll") {
    if (questions.length !== 1) return "A poll has exactly one question";
    if (!["single_choice", "scale"].includes(questions[0].type)) return "A poll must be a choice or a scale question";
  }

  for (const q of questions) {
    if (q.type === "page") continue;
    if (CHOICE_TYPES.includes(q.type)) {
      const options = q.options ?? [];
      if (options.length < 2) return `"${q.prompt}" needs at least 2 choices`;
      if (new Set(options).size !== options.length) return `"${q.prompt}" has duplicate choices`;
    }
    if (q.type === "grid") {
      const rows = q.options ?? [];
      const columns = q.columns ?? [];
      if (!rows.length) return `"${q.prompt}" needs at least one row`;
      if (columns.length < 2) return `"${q.prompt}" needs at least 2 columns`;
      if (new Set(rows).size !== rows.length || new Set(columns).size !== columns.length) {
        return `"${q.prompt}" has duplicate rows or columns`;
      }
    }
    if (q.type === "scale") {
      const { scaleMin: min, scaleMax: max } = q;
      if (min === undefined || max === undefined || min >= max || max - min > MAX_SCALE_STEPS) {
        return `"${q.prompt}" needs a scale from a lower to a higher number (at most ${MAX_SCALE_STEPS} steps)`;
      }
    }
  }
  return null;
}

// ---------- answers ----------

function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

function checkAnswer(q: FormQuestion, v: unknown): string | null {
  const options = q.options ?? [];
  switch (q.type) {
    case "short_text":
      return typeof v === "string" && v.trim().length <= MAX_SHORT ? null : `Keep it under ${MAX_SHORT} characters`;
    case "paragraph":
      return typeof v === "string" && v.trim().length <= MAX_LONG ? null : `Keep it under ${MAX_LONG} characters`;
    case "single_choice": {
      if (typeof v !== "string") return "Invalid answer";
      if (options.includes(v)) return null;
      return q.allowOther && v.trim().length > 0 && v.length <= MAX_CHOICE ? null : "Choose one of the options";
    }
    case "multi_choice": {
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return "Invalid answer";
      const picks = v as string[];
      for (const x of picks) {
        const fine = options.includes(x) || (q.allowOther && x.trim().length > 0 && x.length <= MAX_CHOICE);
        if (!fine) return "Choose from the options";
      }
      return new Set(picks).size === picks.length ? null : "Each choice can only be picked once";
    }
    case "scale":
      if (typeof v !== "number" || !Number.isInteger(v) || v < (q.scaleMin ?? 1) || v > (q.scaleMax ?? 5)) {
        return "Choose a value on the scale";
      }
      return null;
    case "grid": {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return "Invalid answer";
      const grid = v as Record<string, unknown>;
      const columns = q.columns ?? [];
      for (const [row, col] of Object.entries(grid)) {
        if (!options.includes(row) || typeof col !== "string" || !columns.includes(col)) return "Invalid rating";
      }
      if (q.required && options.some((row) => !(row in grid))) return "Rate every row";
      return null;
    }
    default:
      return "This question cannot be answered";
  }
}

// ---------- results ----------

type AnswerRow = { questionId: string; value: unknown };

// Counts and averages per question. Never includes who answered.
function summarize(questions: FormQuestion[], rows: AnswerRow[]) {
  const values = new Map<string, unknown[]>();
  for (const r of rows) {
    const list = values.get(r.questionId) ?? [];
    list.push(r.value);
    values.set(r.questionId, list);
  }

  return questions
    .filter((q) => q.type !== "page")
    .map((q) => {
      const answers = values.get(q.id) ?? [];
      const base = { questionId: q.id, type: q.type, prompt: q.prompt, answered: answers.length };

      if (CHOICE_TYPES.includes(q.type)) {
        const counts = new Map<string, number>();
        for (const o of q.options ?? []) counts.set(o, 0);
        const otherTexts: string[] = [];
        for (const v of answers) {
          const picks = Array.isArray(v) ? v : [v];
          for (const p of picks) {
            if (typeof p !== "string") continue;
            if (counts.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
            else otherTexts.push(p); // typed into "Other"
          }
        }
        return {
          ...base,
          counts: Array.from(counts.entries()).map(([label, count]) => ({ label, count })),
          otherCount: otherTexts.length,
          otherTexts: otherTexts.slice(0, 200),
        };
      }

      if (q.type === "scale") {
        const min = q.scaleMin ?? 1;
        const max = q.scaleMax ?? 5;
        const distribution = Array.from({ length: max - min + 1 }, (_, i) => ({ value: min + i, count: 0 }));
        let sum = 0;
        let n = 0;
        for (const v of answers) {
          const slot = typeof v === "number" ? distribution[v - min] : undefined;
          if (slot) {
            slot.count++;
            sum += v as number;
            n++;
          }
        }
        const average = n ? Math.round((sum / n) * 100) / 100 : null;
        return { ...base, average, distribution };
      }

      if (q.type === "grid") {
        const columns = q.columns ?? [];
        const rowsOut = (q.options ?? []).map((row) => ({
          label: row,
          counts: columns.map((col) => answers.filter((a) => (a as Record<string, unknown>)[row] === col).length),
        }));
        return { ...base, grid: { columns, rows: rowsOut } };
      }

      // short_text and paragraph: the answers themselves
      return { ...base, texts: answers.filter((a): a is string => typeof a === "string").slice(0, 200) };
    });
}

// ---------- routes ----------

export function registerFormRoutes(app: Express, { requireAuth, requireNonVisitor }: { requireAuth: RequestHandler; requireNonVisitor: RequestHandler }) {
  async function currentUser(req: Request): Promise<User | undefined> {
    return req.session.userId ? storage.getUser(req.session.userId) : undefined;
  }

  // Which of these forms has this viewer already answered (members by account, visitors by connection)
  async function answeredIds(req: Request, viewer: Viewer, list: Form[]): Promise<Set<string>> {
    if (viewer.user) return new Set(await storage.getFormIdsAnsweredBy(viewer.user.id));
    if (!viewer.isVisitor) return new Set();
    const publicForms = list.filter((f) => f.audience === "public");
    const hashes = await Promise.all(publicForms.map((f) => formIpHash(req, f.id)));
    return new Set(await storage.getFormIdsAnsweredByIpHashes(hashes));
  }

  // List all forms
  app.get("/api/forms", requireAuth, async (req, res) => {
    try {
      const viewer = await getViewer(req);
      const list = await storage.listForms();
      const answeredSet = await answeredIds(req, viewer, list);
      const now = new Date();
      res.json(list.map((f) => ({
        id: f.id,
        title: f.title,
        description: f.description,
        kind: f.kind,
        audience: f.audience,
        isMandatory: f.isMandatory,
        isAnonymous: f.isAnonymous,
        isOpen: f.isOpen,
        closesAt: f.closesAt,
        closed: isClosed(f, now),
        createdAt: f.createdAt,
        creatorName: f.creatorName,
        responseCount: f.responseCount,
        hasResponded: answeredSet.has(f.id),
        canAnswer: !isClosed(f, now) && !answeredSet.has(f.id) && mayAnswer(viewer, f),
      })));
    } catch (error) {
      console.error("Failed to list forms:", error);
      res.status(500).json({ message: "Failed to load forms" });
    }
  });

  // Mandatory forms this viewer still has to answer (shown as a reminder banner)
  app.get("/api/forms/pending", requireAuth, async (req, res) => {
    try {
      const viewer = await getViewer(req);
      const now = new Date();
      const list = (await storage.listForms()).filter((f) => f.isMandatory && !isClosed(f, now) && mayAnswer(viewer, f));
      const answeredSet = await answeredIds(req, viewer, list);
      res.json(list.filter((f) => !answeredSet.has(f.id)).map((f) => ({ id: f.id, title: f.title })));
    } catch (error) {
      console.error("Failed to list pending forms:", error);
      res.status(500).json({ message: "Failed to load forms" });
    }
  });

  // One form with its questions, and what this viewer may do
  app.get("/api/forms/:id", requireAuth, async (req, res) => {
    try {
      const form = await storage.getForm(req.params.id);
      if (!form) return res.status(404).json({ message: "Form not found" });

      const viewer = await getViewer(req);
      const [questions, creator, hasResponded] = await Promise.all([
        storage.getFormQuestions(form.id),
        storage.getUser(form.creatorId),
        hasAnswered(req, viewer, form),
      ]);
      const closed = isClosed(form);
      const canManage = !!viewer.user && canManageForm(viewer.user, form);

      res.json({
        ...form,
        creatorName: creator?.name ?? null,
        questions,
        closed,
        hasResponded,
        canRespond: !closed && !hasResponded && mayAnswer(viewer, form),
        canEdit: !closed && hasResponded && !!viewer.user && form.allowEdits,
        needsBotCheck: !viewer.user, // visitors answering a public form
        canManage,
        canViewResults: mayViewResults(viewer, form),
      });
    } catch (error) {
      console.error("Failed to load form:", error);
      res.status(500).json({ message: "Failed to load form" });
    }
  });

  // Bot check for a visitor about to answer a public form
  app.get("/api/forms/:id/challenge", requireAuth, rateLimit(30, 10 * 60 * 1000), async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      const form = await storage.getForm(req.params.id);
      if (!form || form.audience !== "public") return res.status(404).json({ message: "Form not found" });
      if (await storage.hasFormResponseFromIp(form.id, await formIpHash(req, form.id))) {
        return res.json({ alreadySent: true });
      }
      res.json({ alreadySent: false, challenge: await issueChallenge(), bits: POW_BITS });
    } catch (error) {
      console.error("Form challenge error:", error);
      res.status(500).json({ message: "Couldn't load the form. Please try again." });
    }
  });

  // Create a form or poll (admins, teachers, Parliament members)
  app.post("/api/forms", requireNonVisitor, async (req, res) => {
    try {
      const me = await currentUser(req);
      if (!me || !canCreateForms(me)) {
        return res.status(403).json({ message: "Only admins, teachers and Parliament members can create forms" });
      }

      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid form" });
      }
      const body = parsed.data;
      const kind = body.kind ?? "form";

      const problem = checkQuestions(kind, body.questions);
      if (problem) return res.status(400).json({ message: problem });

      let closesAt: Date | null = null;
      if (body.closesAt) {
        closesAt = new Date(body.closesAt);
        if (closesAt <= new Date()) return res.status(400).json({ message: "The closing time must be in the future" });
      }

      // Same content rules as posts and events
      const text = [
        body.title,
        body.description ?? "",
        body.confirmationMessage ?? "",
        ...body.questions.flatMap((q) => [q.prompt, q.helpText ?? "", ...(q.options ?? []), ...(q.columns ?? [])]),
      ].join("\n");
      await requireModeration(text);

      const form = await storage.createForm(
        {
          title: body.title,
          description: body.description || null,
          kind,
          audience: body.audience ?? "members",
          isMandatory: body.isMandatory ?? false,
          creatorId: me.id,
          isAnonymous: body.isAnonymous ?? false,
          showResults: body.showResults ?? true,
          // Visitors can't come back to edit, so edits only make sense for members
          allowEdits: body.audience === "public" ? false : (body.allowEdits ?? false),
          confirmationMessage: body.confirmationMessage || null,
          closesAt,
        },
        body.questions.map((q) => {
          const choice = CHOICE_TYPES.includes(q.type);
          const scale = q.type === "scale";
          return {
            type: q.type,
            prompt: q.prompt,
            helpText: q.helpText || null,
            required: q.type === "page" ? false : (q.required ?? false),
            options: choice || q.type === "grid" ? (q.options ?? null) : null,
            columns: q.type === "grid" ? (q.columns ?? null) : null,
            allowOther: choice ? (q.allowOther ?? false) : false,
            scaleMin: scale ? q.scaleMin ?? null : null,
            scaleMax: scale ? q.scaleMax ?? null : null,
            scaleLowLabel: scale ? q.scaleLowLabel || null : null,
            scaleHighLabel: scale ? q.scaleHighLabel || null : null,
          };
        }),
      );

      res.status(201).json({ id: form.id });
    } catch (error) {
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Failed to create form:", error);
      res.status(500).json({ message: "Failed to create form" });
    }
  });

  // Answer a form. Every required question must be answered; one answer per member (or per connection for visitors).
  // Signed-in people go through the normal member checks (bans etc.); visitors through the bot check below.
  const memberChecks: RequestHandler = (req, res, next) => (req.session.userId ? requireNonVisitor(req, res, next) : next());

  app.post("/api/forms/:id/responses", requireAuth, memberChecks, rateLimit(20, 10 * 60 * 1000), async (req, res) => {
    try {
      const viewer = await getViewer(req);
      const form = await storage.getForm(req.params.id);
      if (!form) return res.status(404).json({ message: "Form not found" });
      if (isClosed(form)) return res.status(403).json({ message: "This form is closed" });
      if (!mayAnswer(viewer, form)) {
        return res.status(403).json({ message: "Only signed-in members can answer this form" });
      }

      const parsed = z
        .object({
          answers: z.array(z.object({ questionId: z.string().max(64), value: z.unknown() })).max(300),
          challenge: z.string().max(400).optional(),
          solution: z.string().max(20).optional(),
          website: z.string().max(500).optional(), // honeypot: people never see it
        })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid answers" });

      let challengeNonce: string | null = null;
      if (!viewer.user) {
        // Bots that fill every field get a quiet "thanks" so they learn nothing
        if (parsed.data.website) return res.status(201).json({ message: "Answer received" });
        const check = await checkChallenge(parsed.data.challenge ?? "", parsed.data.solution ?? "");
        if (!check.ok) return res.status(400).json({ message: check.message, retryChallenge: true });
        challengeNonce = check.nonce;
      }

      const questions = await storage.getFormQuestions(form.id);
      const answerable = questions.filter((q) => q.type !== "page");
      const byId = new Map(answerable.map((q) => [q.id, q]));

      const given = new Map<string, unknown>();
      for (const a of parsed.data.answers) {
        if (!byId.has(a.questionId)) return res.status(400).json({ message: "Unknown question" });
        given.set(a.questionId, a.value);
      }

      const errors: Record<string, string> = {};
      const toSave: Array<{ questionId: string; value: unknown }> = [];
      for (const q of answerable) {
        const v = given.get(q.id);
        if (isEmptyValue(v)) {
          if (q.required) errors[q.id] = "This question is required";
          continue;
        }
        const problem = checkAnswer(q, v);
        if (problem) errors[q.id] = problem;
        else toSave.push({ questionId: q.id, value: v });
      }
      if (Object.keys(errors).length > 0) {
        return res.status(400).json({ message: "Please answer the highlighted questions", errors });
      }

      const typed = toSave
        .map((a) => (typeof a.value === "string" ? a.value : Array.isArray(a.value) ? a.value.join("\n") : ""))
        .filter(Boolean)
        .join("\n");
      if (typed.trim()) await requireModeration(typed);

      // Changing an earlier answer (members, on forms that allow it)
      if (req.query.edit === "1") {
        if (!viewer.user || !form.allowEdits) return res.status(403).json({ message: "Answers to this form can't be changed" });
        const replaced = await storage.replaceFormResponse(form.id, viewer.user.id, toSave);
        if (!replaced) return res.status(404).json({ message: "You haven't answered this form yet" });
        return res.json({ message: "Answer updated", confirmationMessage: form.confirmationMessage });
      }

      const who = viewer.user ? { userId: viewer.user.id } : { ipHash: await formIpHash(req, form.id) };
      const saved = await storage.submitFormResponse(form.id, who, toSave);
      if (!saved) {
        return res.status(409).json({
          message: viewer.user ? "You have already answered this form" : "An answer was already sent from this internet connection",
        });
      }
      if (challengeNonce) markChallengeUsed(challengeNonce);

      res.status(201).json({ message: "Answer received", confirmationMessage: form.confirmationMessage });
    } catch (error) {
      if (error instanceof Error && error.message.includes("community guidelines")) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Failed to submit form response:", error);
      res.status(500).json({ message: "Failed to send your answer" });
    }
  });

  // The signed-in member's own answer, to change it on forms that allow edits
  app.get("/api/forms/:id/my-response", requireNonVisitor, async (req, res) => {
    try {
      const form = await storage.getForm(req.params.id);
      if (!form) return res.status(404).json({ message: "Form not found" });
      const rows = await storage.getMyFormAnswers(form.id, req.session.userId!);
      res.json({ answers: rows });
    } catch (error) {
      console.error("Failed to load own form answers:", error);
      res.status(500).json({ message: "Failed to load your answers" });
    }
  });

  // Every answer as a spreadsheet (CSV, opens in Excel/Sheets). Creator and admins only.
  app.get("/api/forms/:id/export.csv", requireNonVisitor, async (req, res) => {
    try {
      const me = await currentUser(req);
      const form = await storage.getForm(req.params.id);
      if (!me || !form) return res.status(404).json({ message: "Form not found" });
      if (!canManageForm(me, form)) return res.status(403).json({ message: "Only the creator or an admin can download answers" });

      const [questions, responses, rows] = await Promise.all([
        storage.getFormQuestions(form.id),
        storage.getFormResponseList(form.id),
        storage.getFormAnswerRows(form.id),
      ]);
      const answerable = questions.filter((q) => q.type !== "page");
      const byResponse = new Map<string, Map<string, unknown>>();
      for (const r of rows) {
        const m = byResponse.get(r.responseId) ?? new Map<string, unknown>();
        m.set(r.questionId, r.value);
        byResponse.set(r.responseId, m);
      }

      // Grid questions get one column per row ("Question [row]"), like Google Forms
      const header = ["Submitted at"];
      if (!form.isAnonymous) header.push("Name");
      const cells: Array<(answers: Map<string, unknown>) => string> = [];
      for (const q of answerable) {
        if (q.type === "grid") {
          for (const row of q.options ?? []) {
            header.push(`${q.prompt} [${row}]`);
            cells.push((a) => {
              const v = a.get(q.id) as Record<string, string> | undefined;
              return v?.[row] ?? "";
            });
          }
        } else {
          header.push(q.prompt);
          cells.push((a) => {
            const v = a.get(q.id);
            if (v === undefined || v === null) return "";
            return Array.isArray(v) ? v.join("; ") : String(v);
          });
        }
      }

      const lines = [header];
      for (const r of responses) {
        const answers = byResponse.get(r.id) ?? new Map<string, unknown>();
        const line = [r.submittedAt.toISOString()];
        if (!form.isAnonymous) line.push(r.name ?? "Visitor");
        lines.push(line.concat(cells.map((c) => c(answers))));
      }

      const csvCell = (v: string) => {
        // Stop spreadsheet apps from running typed text as a formula
        const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
        return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const csv = "\uFEFF" + lines.map((l) => l.map(csvCell).join(",")).join("\r\n"); // BOM: Excel reads Arabic correctly
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="form-${form.id.slice(0, 8)}.csv"`);
      res.send(csv);
    } catch (error) {
      console.error("Failed to export form:", error);
      res.status(500).json({ message: "Failed to export answers" });
    }
  });

  // Results: counts per question. Names of respondents only for named forms, and only to the creator or admins.
  app.get("/api/forms/:id/results", requireAuth, async (req, res) => {
    try {
      const viewer = await getViewer(req);
      const form = await storage.getForm(req.params.id);
      if (!form) return res.status(404).json({ message: "Form not found" });

      const canManage = !!viewer.user && canManageForm(viewer.user, form);
      if (!mayViewResults(viewer, form)) {
        return res.status(403).json({ message: form.showResults ? "Sign in to see the results" : "The creator has hidden the results" });
      }

      const [questions, rows, respondents] = await Promise.all([
        storage.getFormQuestions(form.id),
        storage.getFormAnswerRows(form.id),
        storage.getFormRespondents(form.id),
      ]);

      res.json({
        isAnonymous: form.isAnonymous,
        responseCount: respondents.length,
        questions: summarize(questions, rows),
        // Visitors on public forms have no name; they are listed as visitors
        respondents: canManage && !form.isAnonymous ? respondents : undefined,
      });
    } catch (error) {
      console.error("Failed to load form results:", error);
      res.status(500).json({ message: "Failed to load results" });
    }
  });

  // Close/reopen, show or hide results, set a closing time (creator or admin)
  app.patch("/api/forms/:id", requireAuth, async (req, res) => {
    try {
      const me = await currentUser(req);
      const form = await storage.getForm(req.params.id);
      if (!me || !form) return res.status(404).json({ message: "Form not found" });
      if (!canManageForm(me, form)) return res.status(403).json({ message: "Only the creator or an admin can change this form" });

      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid update" });

      const updates: { isOpen?: boolean; showResults?: boolean; isMandatory?: boolean; allowEdits?: boolean; closesAt?: Date | null } = {};
      if (parsed.data.isOpen !== undefined) updates.isOpen = parsed.data.isOpen;
      if (parsed.data.showResults !== undefined) updates.showResults = parsed.data.showResults;
      if (parsed.data.isMandatory !== undefined) updates.isMandatory = parsed.data.isMandatory;
      if (parsed.data.allowEdits !== undefined && form.audience !== "public") updates.allowEdits = parsed.data.allowEdits;
      if (parsed.data.closesAt !== undefined) updates.closesAt = parsed.data.closesAt ? new Date(parsed.data.closesAt) : null;

      const updated = await storage.updateForm(form.id, updates);
      res.json(updated);
    } catch (error) {
      console.error("Failed to update form:", error);
      res.status(500).json({ message: "Failed to update form" });
    }
  });

  // Delete a form and all its answers (creator or admin)
  app.delete("/api/forms/:id", requireAuth, async (req, res) => {
    try {
      const me = await currentUser(req);
      const form = await storage.getForm(req.params.id);
      if (!me || !form) return res.status(404).json({ message: "Form not found" });
      if (!canManageForm(me, form)) return res.status(403).json({ message: "Only the creator or an admin can delete this form" });

      await storage.deleteForm(form.id);
      res.json({ message: "Form deleted" });
    } catch (error) {
      console.error("Failed to delete form:", error);
      res.status(500).json({ message: "Failed to delete form" });
    }
  });
}
