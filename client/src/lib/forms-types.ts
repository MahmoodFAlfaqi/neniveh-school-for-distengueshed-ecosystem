// Types and helpers shared by the forms pages (they mirror server/forms.ts)

export type QuestionType = "short_text" | "paragraph" | "single_choice" | "multi_choice" | "scale" | "grid" | "page";

/** Marker for the "Other" choice in the answer form (never sent to the server) */
export const OTHER = "__other__";

export type FormQuestion = {
  id: string;
  position: number;
  type: QuestionType;
  prompt: string;
  helpText: string | null;
  required: boolean;
  options: string[] | null;
  columns: string[] | null;
  allowOther: boolean;
  scaleMin: number | null;
  scaleMax: number | null;
  scaleLowLabel: string | null;
  scaleHighLabel: string | null;
};

export type Audience = "members" | "public";

export type FormDetail = {
  id: string;
  title: string;
  description: string | null;
  kind: "form" | "poll";
  audience: Audience;
  isMandatory: boolean;
  isAnonymous: boolean;
  isOpen: boolean;
  showResults: boolean;
  allowEdits: boolean;
  confirmationMessage: string | null;
  closesAt: string | null;
  creatorName: string | null;
  closed: boolean;
  hasResponded: boolean;
  canRespond: boolean;
  canEdit: boolean;
  needsBotCheck: boolean;
  canManage: boolean;
  canViewResults: boolean;
  questions: FormQuestion[];
};

export type FormListItem = {
  id: string;
  title: string;
  description: string | null;
  kind: "form" | "poll";
  audience: Audience;
  isMandatory: boolean;
  isAnonymous: boolean;
  isOpen: boolean;
  closed: boolean;
  closesAt: string | null;
  createdAt: string;
  creatorName: string | null;
  responseCount: number;
  hasResponded: boolean;
  canAnswer: boolean;
};

export type ResultSummary = {
  questionId: string;
  type: QuestionType;
  prompt: string;
  answered: number;
  counts?: { label: string; count: number }[];
  otherCount?: number;
  otherTexts?: string[];
  average?: number | null;
  distribution?: { value: number; count: number }[];
  grid?: { columns: string[]; rows: { label: string; counts: number[] }[] };
  texts?: string[];
};

export type FormResults = {
  isAnonymous: boolean;
  responseCount: number;
  questions: ResultSummary[];
  respondents?: { userId: string | null; name: string | null; submittedAt: string }[];
};

export const isChoice = (type: QuestionType) => type === "single_choice" || type === "multi_choice";

/** The value a question holds once the person has answered it; undefined when empty */
export function answerValue(q: FormQuestion, raw: unknown, other?: string): unknown {
  if (q.type === "single_choice") {
    if (raw === OTHER) return (other ?? "").trim() || undefined;
    return typeof raw === "string" ? raw : undefined;
  }
  if (q.type === "multi_choice") {
    const list = Array.isArray(raw) ? (raw as string[]) : [];
    const values = list.map((x) => (x === OTHER ? (other ?? "").trim() : x)).filter(Boolean);
    return values.length ? values : undefined;
  }
  if (q.type === "short_text" || q.type === "paragraph") {
    const text = typeof raw === "string" ? raw.trim() : "";
    return text || undefined;
  }
  if (q.type === "grid") {
    const grid = (raw ?? {}) as Record<string, string>;
    return Object.keys(grid).length ? grid : undefined;
  }
  if (q.type === "scale") return typeof raw === "number" ? raw : undefined;
  return undefined;
}

/** Pages split at "page" questions. Empty pages are dropped. */
export function buildPages(questions: FormQuestion[]) {
  const pages: { header: FormQuestion | null; items: FormQuestion[] }[] = [{ header: null, items: [] }];
  for (const q of questions) {
    if (q.type === "page") pages.push({ header: q, items: [] });
    else pages[pages.length - 1].items.push(q);
  }
  return pages.filter((p) => p.items.length > 0);
}

/** Client-side check for a required question (the server checks again) */
export function missingRequired(q: FormQuestion, raw: unknown, other?: string): boolean {
  if (!q.required || q.type === "page") return false;
  const value = answerValue(q, raw, other);
  if (value === undefined) return true;
  if (q.type === "grid") {
    const grid = value as Record<string, string>;
    return (q.options ?? []).some((row) => !(row in grid));
  }
  return false;
}

/** Turns a saved answer back into the answer form's state (to edit an earlier answer) */
export function toRawAnswer(q: FormQuestion, value: unknown): { raw: unknown; other?: string } {
  const options = q.options ?? [];
  if (q.type === "single_choice" && typeof value === "string" && !options.includes(value)) {
    return { raw: OTHER, other: value };
  }
  if (q.type === "multi_choice" && Array.isArray(value)) {
    const typed = (value as string[]).find((v) => !options.includes(v));
    const picks = (value as string[]).map((v) => (options.includes(v) ? v : OTHER));
    return { raw: picks, other: typed };
  }
  return { raw: value };
}

/** Who may create forms (the server checks again) */
export function canCreateForms(user: { role: string; isParliamentMember?: boolean; accountStatus?: string } | null | undefined) {
  if (!user) return false;
  return user.role === "admin" || user.role === "teacher" || (!!user.isParliamentMember && user.accountStatus !== "suspended");
}
