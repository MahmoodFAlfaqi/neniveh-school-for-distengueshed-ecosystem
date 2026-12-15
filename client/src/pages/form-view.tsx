import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BarChart3, CheckCircle2, Loader2, Lock, Pencil, ShieldCheck, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { queryClient } from "@/lib/queryClient";
import { solveChallenge } from "@/lib/pow";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  OTHER,
  answerValue,
  buildPages,
  missingRequired,
  toRawAnswer,
  type FormDetail,
  type FormQuestion,
} from "@/lib/forms-types";
import { PollResults } from "@/pages/form-results";

type Phase = "form" | "sending" | "done";

export default function FormViewPage() {
  const { id } = useParams<{ id: string }>();
  const { t, dir } = useI18n();
  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;

  const { data: form, isLoading, error, refetch } = useQuery<FormDetail>({
    queryKey: ["/api/forms", id],
    retry: false,
  });

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/forms" data-testid="link-back-forms">
          <BackIcon className="h-4 w-4" aria-hidden="true" />
          {t("forms.back")}
        </Link>
      </Button>

      {isLoading ? (
        <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
          <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
        </div>
      ) : error || !form ? (
        <Alert variant="destructive">
          <AlertDescription>{(error as Error | null)?.message || t("forms.notFound")}</AlertDescription>
        </Alert>
      ) : (
        <FormBody form={form} onChanged={() => refetch()} />
      )}
    </div>
  );
}

function FormHeader({ form }: { form: FormDetail }) {
  const { t } = useI18n();
  return (
    <Card className="overflow-hidden">
      <div className="h-2 bg-gradient-to-r from-primary to-secondary" aria-hidden="true" />
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{t(form.kind === "poll" ? "forms.kind.poll" : "forms.kind.form")}</Badge>
          {form.isMandatory && !form.closed && <Badge className="bg-amber-500 text-amber-950 hover:bg-amber-500">{t("forms.badge.mandatory")}</Badge>}
          {form.isAnonymous && <Badge variant="outline">{t("forms.badge.anonymous")}</Badge>}
        </div>
        <CardTitle className="text-2xl leading-snug" dir="auto">
          {form.title}
        </CardTitle>
        {form.description && (
          <CardDescription className="whitespace-pre-line text-sm leading-relaxed" dir="auto">
            {form.description}
          </CardDescription>
        )}
        {form.creatorName && <p className="text-xs text-muted-foreground">{t("forms.by", { name: form.creatorName })}</p>}
      </CardHeader>
    </Card>
  );
}

function StatusCard({
  icon: Icon,
  title,
  desc,
  tone = "primary",
  children,
  testId,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc?: string | null;
  tone?: "primary" | "success" | "muted";
  children?: React.ReactNode;
  testId?: string;
}) {
  const color = tone === "success" ? "text-green-600 dark:text-green-400" : tone === "muted" ? "text-muted-foreground" : "text-primary";
  return (
    <Card data-testid={testId}>
      <CardContent className="space-y-3 py-8 text-center" role="status">
        <Icon className={cn("mx-auto h-12 w-12", color)} aria-hidden="true" />
        <h2 className="text-xl font-semibold">{title}</h2>
        {desc && (
          <p className="mx-auto max-w-md whitespace-pre-line text-sm text-muted-foreground" dir="auto">
            {desc}
          </p>
        )}
        {children && <div className="flex flex-wrap justify-center gap-2 pt-2">{children}</div>}
      </CardContent>
    </Card>
  );
}

function ResultsLink({ form }: { form: FormDetail }) {
  const { t } = useI18n();
  if (!form.canViewResults) return null;
  return (
    <Button asChild variant="outline">
      <Link href={`/forms/${form.id}/results`} data-testid="link-results">
        <BarChart3 className="h-4 w-4" aria-hidden="true" />
        {t("forms.seeResults")}
      </Link>
    </Button>
  );
}

function FormBody({ form, onChanged }: { form: FormDetail; onChanged: () => void }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [done, setDone] = useState<{ updated: boolean; message: string | null } | null>(null);

  const finish = (updated: boolean, message: string | null) => {
    setDone({ updated, message });
    setEditing(false);
    queryClient.invalidateQueries({ queryKey: ["/api/forms"] });
    queryClient.invalidateQueries({ queryKey: ["/api/forms/pending"] });
    queryClient.invalidateQueries({ queryKey: ["/api/forms", form.id, "results"] });
    onChanged();
  };

  const isPoll = form.kind === "poll";

  let body: React.ReactNode;
  if (done) {
    body = (
      <StatusCard
        icon={CheckCircle2}
        tone="success"
        title={t(done.updated ? "forms.updated.title" : "forms.sent.title")}
        desc={done.message || t("forms.sent.desc")}
        testId="form-sent"
      >
        {form.canEdit && (
          <Button variant="outline" onClick={() => { setDone(null); setEditing(true); }}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {t("forms.edit")}
          </Button>
        )}
        {!isPoll && <ResultsLink form={form} />}
      </StatusCard>
    );
  } else if (editing || form.canRespond) {
    body = <AnswerForm form={form} editing={editing} onDone={finish} onAlready={onChanged} />;
  } else if (form.hasResponded) {
    body = (
      <StatusCard
        icon={ShieldCheck}
        title={t("forms.already.title")}
        desc={form.needsBotCheck ? t("forms.already.visitor") : form.allowEdits ? null : t("forms.already.member")}
        testId="form-already"
      >
        {form.canEdit && (
          <Button onClick={() => setEditing(true)} data-testid="button-edit-answers">
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {t("forms.edit")}
          </Button>
        )}
        {!isPoll && <ResultsLink form={form} />}
      </StatusCard>
    );
  } else if (form.closed) {
    body = (
      <StatusCard icon={XCircle} tone="muted" title={t("forms.closed.title")} desc={t("forms.closed.desc")} testId="form-closed">
        {!isPoll && <ResultsLink form={form} />}
      </StatusCard>
    );
  } else {
    body = (
      <StatusCard icon={Lock} tone="muted" title={t("forms.membersOnly.title")} desc={t("forms.membersOnly.desc")} testId="form-members-only">
        {!isPoll && <ResultsLink form={form} />}
      </StatusCard>
    );
  }

  // Polls show their results right under the question once answered (or closed)
  const showPollResults = isPoll && form.canViewResults && (done || form.hasResponded || form.closed) && !editing;

  return (
    <div className="space-y-4">
      <FormHeader form={form} />
      {body}
      {showPollResults && <PollResults formId={form.id} />}
      {form.canManage && (
        <div className="text-center">
          <Button asChild variant="link">
            <Link href={`/forms/${form.id}/results`}>{t("forms.results.manage")}</Link>
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------- answering ----------

type Work = { challenge: string; solution: Promise<string>; abort: AbortController };

function AnswerForm({
  form,
  editing,
  onDone,
  onAlready,
}: {
  form: FormDetail;
  editing: boolean;
  onDone: (updated: boolean, message: string | null) => void;
  onAlready: () => void;
}) {
  const { t } = useI18n();
  const pages = useMemo(() => buildPages(form.questions), [form.questions]);
  const [pageIndex, setPageIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [others, setOthers] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("form");
  const [website, setWebsite] = useState(""); // honeypot for visitors
  const topRef = useRef<HTMLFormElement>(null);
  // Latest callbacks without restarting the bot check on every render
  const onAlreadyRef = useRef(onAlready);
  onAlreadyRef.current = onAlready;
  const loadFailedText = t("forms.loadFailed");
  const loadFailedRef = useRef(loadFailedText);
  loadFailedRef.current = loadFailedText;

  // Editing: start from the member's saved answers
  const { data: mine, isLoading: loadingMine } = useQuery<{ answers: { questionId: string; value: unknown }[] }>({
    queryKey: ["/api/forms", form.id, "my-response"],
    enabled: editing,
    staleTime: 0,
  });
  useEffect(() => {
    if (!editing || !mine) return;
    const raw: Record<string, unknown> = {};
    const other: Record<string, string> = {};
    for (const a of mine.answers) {
      const q = form.questions.find((x) => x.id === a.questionId);
      if (!q) continue;
      const r = toRawAnswer(q, a.value);
      raw[q.id] = r.raw;
      if (r.other) other[q.id] = r.other;
    }
    setAnswers(raw);
    setOthers(other);
  }, [editing, mine, form.questions]);

  // Visitors: bot check (proof of work) runs in the background while they answer
  const work = useRef<Work | null>(null);
  const loadChallenge = useCallback(async () => {
    work.current?.abort.abort();
    work.current = null;
    const res = await fetch(`/api/forms/${form.id}/challenge`, { credentials: "include", cache: "no-store" });
    if (!res.ok) throw new Error(loadFailedRef.current);
    const data = await res.json();
    if (data.alreadySent) {
      onAlreadyRef.current();
      return;
    }
    const abort = new AbortController();
    const solution = solveChallenge(data.challenge, data.bits, abort.signal);
    solution.catch(() => {});
    work.current = { challenge: data.challenge, solution, abort };
  }, [form.id]);

  useEffect(() => {
    if (!form.needsBotCheck) return;
    loadChallenge().catch(() => {});
    return () => work.current?.abort.abort();
  }, [form.needsBotCheck, loadChallenge]);

  const setAnswer = (qid: string, value: unknown) => {
    setAnswers((a) => ({ ...a, [qid]: value }));
    setErrors((e) => {
      if (!e[qid]) return e;
      const { [qid]: _, ...rest } = e;
      return rest;
    });
  };
  const setOther = (qid: string, value: string) => {
    setOthers((o) => ({ ...o, [qid]: value }));
    setErrors((e) => {
      if (!e[qid]) return e;
      const { [qid]: _, ...rest } = e;
      return rest;
    });
  };

  const scrollToTop = () => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  const checkPage = (index: number) => {
    const found: Record<string, string> = {};
    for (const q of pages[index]?.items ?? []) {
      if (missingRequired(q, answers[q.id], others[q.id])) found[q.id] = t("forms.missing");
      // "Other" picked but left empty
      else if (q.allowOther && (answers[q.id] === OTHER || (Array.isArray(answers[q.id]) && (answers[q.id] as string[]).includes(OTHER))) && !(others[q.id] ?? "").trim()) {
        found[q.id] = t("forms.other.placeholder");
      }
    }
    setErrors((e) => ({ ...e, ...found }));
    return Object.keys(found);
  };

  const focusQuestion = (qid: string) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(`q-${qid}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
    });
  };

  const next = () => {
    const missing = checkPage(pageIndex);
    if (missing.length) {
      focusQuestion(missing[0]);
      return;
    }
    setPageIndex((i) => Math.min(i + 1, pages.length - 1));
    scrollToTop();
  };
  const prev = () => {
    setPageIndex((i) => Math.max(i - 1, 0));
    scrollToTop();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pageIndex < pages.length - 1) {
      next();
      return;
    }
    // Every page, in case someone reached the end with gaps on earlier pages
    for (let i = 0; i < pages.length; i++) {
      const missing = checkPage(i);
      if (missing.length) {
        setPageIndex(i);
        focusQuestion(missing[0]);
        return;
      }
    }

    setFormError(null);
    setPhase("sending");
    try {
      const payload: Record<string, unknown> = {
        answers: form.questions
          .filter((q) => q.type !== "page")
          .map((q) => ({ questionId: q.id, value: answerValue(q, answers[q.id], others[q.id]) }))
          .filter((a) => a.value !== undefined),
      };
      if (form.needsBotCheck) {
        if (!work.current) await loadChallenge();
        if (!work.current) throw new Error(t("forms.loadFailed"));
        payload.challenge = work.current.challenge;
        payload.solution = await work.current.solution;
        payload.website = website;
      }

      const res = await fetch(`/api/forms/${form.id}/responses${editing ? "?edit=1" : ""}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        work.current?.abort.abort();
        onDone(editing, body?.confirmationMessage ?? null);
        return;
      }
      if (res.status === 409) {
        onAlready();
        return;
      }
      setPhase("form");
      if (body?.errors && typeof body.errors === "object") {
        const serverErrors = body.errors as Record<string, string>;
        setErrors(serverErrors);
        const firstPage = pages.findIndex((p) => p.items.some((q) => serverErrors[q.id]));
        if (firstPage >= 0) {
          setPageIndex(firstPage);
          const firstQ = pages[firstPage].items.find((q) => serverErrors[q.id]);
          if (firstQ) focusQuestion(firstQ.id);
        }
      }
      setFormError(body?.message || t("forms.failed"));
      if (form.needsBotCheck) {
        // Each check is single-use
        work.current = null;
        loadChallenge().catch(() => {});
      }
    } catch (err) {
      setPhase("form");
      setFormError(err instanceof Error && err.message ? err.message : t("forms.failed"));
      if (form.needsBotCheck) {
        work.current = null;
        loadChallenge().catch(() => {});
      }
    }
  };

  if (editing && loadingMine) {
    return (
      <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
      </div>
    );
  }

  const page = pages[pageIndex];
  const last = pageIndex === pages.length - 1;
  const hasRequired = form.questions.some((q) => q.required);
  const note = form.needsBotCheck ? t("forms.note.visitor") : form.isAnonymous ? t("forms.note.anonymous") : t("forms.note.named");

  return (
    <form onSubmit={submit} noValidate className="scroll-mt-20 space-y-4" ref={topRef}>
      <div className="space-y-2 px-1 text-sm text-muted-foreground">
        <p>
          {note}
          {form.allowEdits && !form.needsBotCheck && <> {t("forms.note.editable")}</>}
        </p>
        {hasRequired && <p className="text-destructive">{t("forms.requiredNote")}</p>}
      </div>

      {pages.length > 1 && (
        <div className="space-y-1.5 px-1">
          <p className="text-xs font-medium text-muted-foreground" aria-live="polite">
            {t("forms.page", { n: pageIndex + 1, total: pages.length })}
          </p>
          <Progress className="h-2 bg-muted" value={((pageIndex + 1) / pages.length) * 100} aria-label={t("forms.page", { n: pageIndex + 1, total: pages.length })} />
        </div>
      )}

      {page?.header && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader className="py-4">
            <CardTitle className="text-lg" dir="auto">
              {page.header.prompt}
            </CardTitle>
            {page.header.helpText && (
              <CardDescription className="whitespace-pre-line" dir="auto">
                {page.header.helpText}
              </CardDescription>
            )}
          </CardHeader>
        </Card>
      )}

      {page?.items.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          value={answers[q.id]}
          other={others[q.id] ?? ""}
          error={errors[q.id]}
          onChange={(v) => setAnswer(q.id, v)}
          onOther={(v) => setOther(q.id, v)}
        />
      ))}

      {/* Honeypot: hidden from people and screen readers; bots tend to fill it */}
      {form.needsBotCheck && (
        <div aria-hidden="true" style={{ position: "absolute", width: 1, height: 1, margin: -1, padding: 0, border: 0, overflow: "hidden", clip: "rect(0 0 0 0)", clipPath: "inset(50%)", whiteSpace: "nowrap" }}>
          <label htmlFor={`form-website-${form.id}`}>Website</label>
          <input id={`form-website-${form.id}`} name="website" type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </div>
      )}

      {formError && (
        <Alert variant="destructive" data-testid="form-error">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <div className="flex items-center justify-between gap-2">
        {pageIndex > 0 ? (
          <Button type="button" variant="outline" onClick={prev} disabled={phase === "sending"}>
            {t("forms.prev")}
          </Button>
        ) : (
          <span />
        )}
        {last ? (
          <Button type="submit" disabled={phase === "sending"} data-testid="button-submit-form">
            {phase === "sending" ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {form.needsBotCheck ? t("forms.checking") : t("forms.sending")}
              </>
            ) : editing ? (
              t("forms.update")
            ) : (
              t("forms.submit")
            )}
          </Button>
        ) : (
          <Button type="button" onClick={next} data-testid="button-next-page">
            {t("forms.next")}
          </Button>
        )}
      </div>
    </form>
  );
}

// ---------- one question ----------

function QuestionCard({
  question: q,
  value,
  other,
  error,
  onChange,
  onOther,
}: {
  question: FormQuestion;
  value: unknown;
  other: string;
  error?: string;
  onChange: (v: unknown) => void;
  onOther: (v: string) => void;
}) {
  const { t } = useI18n();
  const promptId = `q-${q.id}-prompt`;
  const helpId = `q-${q.id}-help`;
  const errorId = `q-${q.id}-error`;
  const describedBy = [q.helpText ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  const isGroup = q.type !== "short_text" && q.type !== "paragraph";

  const title = (
    <>
      <span dir="auto">{q.prompt}</span>
      {q.required && (
        <span className="ms-1 text-destructive" aria-hidden="true">
          *
        </span>
      )}
      {q.required && <span className="sr-only"> ({t("forms.requiredLabel")})</span>}
    </>
  );

  return (
    <Card id={`q-${q.id}`} className={cn("scroll-mt-24 transition-colors", error && "border-destructive")} data-testid={`question-${q.id}`}>
      <CardContent className="space-y-3 pt-5">
        {isGroup ? (
          <fieldset aria-describedby={describedBy} aria-invalid={!!error} className="space-y-3">
            <legend id={promptId} className="mb-1 text-base font-medium leading-snug">
              {title}
            </legend>
            {q.helpText && (
              <p id={helpId} className="whitespace-pre-line text-sm text-muted-foreground" dir="auto">
                {q.helpText}
              </p>
            )}
            <ChoiceInput q={q} value={value} other={other} onChange={onChange} onOther={onOther} />
          </fieldset>
        ) : (
          <div className="space-y-3">
            <label htmlFor={`input-${q.id}`} id={promptId} className="block text-base font-medium leading-snug">
              {title}
            </label>
            {q.helpText && (
              <p id={helpId} className="whitespace-pre-line text-sm text-muted-foreground" dir="auto">
                {q.helpText}
              </p>
            )}
            {q.type === "short_text" ? (
              <Input
                id={`input-${q.id}`}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => onChange(e.target.value)}
                maxLength={300}
                placeholder={t("forms.answer.placeholder")}
                aria-describedby={describedBy}
                aria-invalid={!!error}
                aria-required={q.required}
                dir="auto"
              />
            ) : (
              <Textarea
                id={`input-${q.id}`}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => onChange(e.target.value)}
                maxLength={4000}
                rows={4}
                placeholder={t("forms.answer.placeholder")}
                aria-describedby={describedBy}
                aria-invalid={!!error}
                aria-required={q.required}
                dir="auto"
              />
            )}
          </div>
        )}
        {error && (
          <p id={errorId} className="text-sm font-medium text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

const optionRow =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-accent/60 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";
const pill =
  "relative flex min-h-11 min-w-[2.75rem] cursor-pointer items-center justify-center rounded-lg border px-3 text-sm font-medium transition-colors hover:bg-accent/60 has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";

function ChoiceInput({
  q,
  value,
  other,
  onChange,
  onOther,
}: {
  q: FormQuestion;
  value: unknown;
  other: string;
  onChange: (v: unknown) => void;
  onOther: (v: string) => void;
}) {
  const { t } = useI18n();
  const name = `q-${q.id}`;
  const options = q.options ?? [];

  if (q.type === "single_choice") {
    const selected = typeof value === "string" ? value : "";
    return (
      <div className="space-y-2">
        {options.map((o) => (
          <label key={o} className={optionRow}>
            <input type="radio" name={name} value={o} checked={selected === o} onChange={() => onChange(o)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
            <span dir="auto">{o}</span>
          </label>
        ))}
        {q.allowOther && (
          <OtherRow
            type="radio"
            name={name}
            checked={selected === OTHER}
            onCheck={() => onChange(OTHER)}
            text={other}
            onText={(v) => {
              onOther(v);
              if (selected !== OTHER) onChange(OTHER);
            }}
          />
        )}
        {selected && !q.required && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            {t("forms.clear")}
          </Button>
        )}
      </div>
    );
  }

  if (q.type === "multi_choice") {
    const picks = Array.isArray(value) ? (value as string[]) : [];
    const toggle = (o: string, on: boolean) => onChange(on ? [...picks.filter((p) => p !== o), o] : picks.filter((p) => p !== o));
    return (
      <div className="space-y-2">
        {options.map((o) => (
          <label key={o} className={optionRow}>
            <input type="checkbox" name={name} checked={picks.includes(o)} onChange={(e) => toggle(o, e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
            <span dir="auto">{o}</span>
          </label>
        ))}
        {q.allowOther && (
          <OtherRow
            type="checkbox"
            name={name}
            checked={picks.includes(OTHER)}
            onCheck={(on) => toggle(OTHER, on)}
            text={other}
            onText={(v) => {
              onOther(v);
              if (!picks.includes(OTHER) && v) toggle(OTHER, true);
            }}
          />
        )}
      </div>
    );
  }

  if (q.type === "scale") {
    const min = q.scaleMin ?? 1;
    const max = q.scaleMax ?? 5;
    const steps = Array.from({ length: max - min + 1 }, (_, i) => min + i);
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {steps.map((n) => (
            <label key={n} className={pill}>
              <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" />
              {n}
            </label>
          ))}
        </div>
        {(q.scaleLowLabel || q.scaleHighLabel) && (
          <div className="flex justify-between gap-4 text-xs text-muted-foreground">
            <span dir="auto">{q.scaleLowLabel ? `${min}: ${q.scaleLowLabel}` : ""}</span>
            <span dir="auto" className="text-end">{q.scaleHighLabel ? `${max}: ${q.scaleHighLabel}` : ""}</span>
          </div>
        )}
      </div>
    );
  }

  if (q.type === "grid") {
    const grid = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, string>;
    const columns = q.columns ?? [];
    return (
      <div className="divide-y rounded-lg border">
        {options.map((row, ri) => (
          <fieldset key={row} className="space-y-2 p-3">
            <legend className="float-start mb-2 w-full text-sm font-medium" dir="auto">
              {row}
            </legend>
            <div className="clear-both flex flex-wrap gap-2">
              {columns.map((col) => (
                <label key={col} className={pill}>
                  <input
                    type="radio"
                    name={`${name}-r${ri}`}
                    value={col}
                    checked={grid[row] === col}
                    onChange={() => onChange({ ...grid, [row]: col })}
                    className="sr-only"
                  />
                  <span dir="auto">{col}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    );
  }

  return null;
}

function OtherRow({
  type,
  name,
  checked,
  onCheck,
  text,
  onText,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  onCheck: (on: boolean) => void;
  text: string;
  onText: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className={cn(optionRow, "cursor-default flex-wrap")}>
      <label className="flex cursor-pointer items-center gap-3">
        <input type={type} name={name} checked={checked} onChange={(e) => onCheck(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
        <span>{t("forms.other")}</span>
      </label>
      <Input
        value={text}
        onChange={(e) => onText(e.target.value)}
        maxLength={200}
        placeholder={t("forms.other.placeholder")}
        aria-label={t("forms.other.placeholder")}
        className="h-9 min-w-[10rem] flex-1"
        dir="auto"
      />
    </div>
  );
}
