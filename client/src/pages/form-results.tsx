import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ar as arLocale } from "date-fns/locale";
import { ArrowLeft, ArrowRight, Download, Loader2, Trash2, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useI18n } from "@/lib/i18n";
import type { FormDetail, FormResults, ResultSummary } from "@/lib/forms-types";

// ---------- pieces shared with the poll view ----------

function Bar({ label, count, total, highlight }: { label: string; count: number; total: number; highlight?: boolean }) {
  const { t } = useI18n();
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <li className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span dir="auto" className="min-w-0 break-words">
          {label}
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {count} · {t("forms.results.percent", { n: pct })}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={highlight ? "h-full rounded-full bg-primary" : "h-full rounded-full bg-primary/70"} style={{ width: `${pct}%` }} />
      </div>
    </li>
  );
}

function TextList({ items }: { items: string[] }) {
  return (
    <ul className="max-h-80 space-y-2 overflow-y-auto pe-1">
      {items.map((text, i) => (
        <li key={i} className="whitespace-pre-wrap break-words rounded-md bg-muted/60 px-3 py-2 text-sm" dir="auto">
          {text}
        </li>
      ))}
    </ul>
  );
}

export function QuestionResult({ q }: { q: ResultSummary }) {
  const { t } = useI18n();

  let body: React.ReactNode = null;
  if (q.answered === 0) {
    body = <p className="text-sm text-muted-foreground">{t("forms.results.none")}</p>;
  } else if (q.counts) {
    // Percent of people who answered this question (checkboxes can add up to more than 100%)
    const max = Math.max(...q.counts.map((c) => c.count), q.otherCount ?? 0);
    body = (
      <div className="space-y-4">
        <ul className="space-y-3">
          {q.counts.map((c) => (
            <Bar key={c.label} label={c.label} count={c.count} total={q.answered} highlight={c.count === max && max > 0} />
          ))}
          {!!q.otherCount && <Bar label={t("forms.results.other")} count={q.otherCount} total={q.answered} highlight={q.otherCount === max} />}
        </ul>
        {!!q.otherTexts?.length && (
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              {t("forms.results.otherAnswers")} ({q.otherTexts.length})
            </summary>
            <div className="pt-3">
              <TextList items={q.otherTexts} />
            </div>
          </details>
        )}
      </div>
    );
  } else if (q.distribution) {
    const max = Math.max(...q.distribution.map((d) => d.count));
    body = (
      <div className="space-y-3">
        {q.average != null && <p className="text-2xl font-bold tabular-nums">{t("forms.results.average", { n: q.average })}</p>}
        <div className="flex h-32 items-end gap-1.5" role="img" aria-label={q.distribution.map((d) => `${d.value}: ${d.count}`).join(", ")}>
          {q.distribution.map((d) => (
            <div key={d.value} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-xs tabular-nums text-muted-foreground">{d.count || ""}</span>
              <div className="w-full rounded-t bg-primary/80" style={{ height: max ? `${(d.count / max) * 100}%` : 0, minHeight: d.count ? 4 : 0 }} />
              <span className="text-xs font-medium tabular-nums">{d.value}</span>
            </div>
          ))}
        </div>
      </div>
    );
  } else if (q.grid) {
    const { columns, rows } = q.grid;
    body = (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="p-2" />
              {columns.map((c) => (
                <th key={c} scope="col" className="p-2 text-center font-medium" dir="auto">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const total = r.counts.reduce((a, b) => a + b, 0);
              const top = Math.max(...r.counts);
              return (
                <tr key={r.label} className="border-t">
                  <th scope="row" className="p-2 text-start font-medium" dir="auto">
                    {r.label}
                  </th>
                  {r.counts.map((n, i) => {
                    const share = total ? n / total : 0;
                    return (
                      <td key={i} className="p-1 text-center tabular-nums">
                        <span
                          className="block rounded px-2 py-1"
                          style={{ backgroundColor: n ? `hsl(var(--primary) / ${0.12 + share * 0.6})` : undefined }}
                        >
                          <span className={n === top && n > 0 ? "font-bold" : undefined}>{n}</span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  } else if (q.texts) {
    body = <TextList items={q.texts} />;
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base leading-snug" dir="auto">
          {q.prompt}
        </CardTitle>
        <CardDescription>{t("forms.results.answered", { n: q.answered })}</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

/** Live results under a poll */
export function PollResults({ formId }: { formId: string }) {
  const { data } = useQuery<FormResults>({
    queryKey: ["/api/forms", formId, "results"],
    refetchInterval: 15_000,
  });
  if (!data) return null;
  return (
    <div className="space-y-4">
      {data.questions.map((q) => (
        <QuestionResult key={q.questionId} q={q} />
      ))}
    </div>
  );
}

// ---------- page ----------

export default function FormResultsPage() {
  const { id } = useParams<{ id: string }>();
  const { t, dir, language } = useI18n();
  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;

  const { data: form, isLoading: formLoading, error: formError } = useQuery<FormDetail>({
    queryKey: ["/api/forms", id],
    retry: false,
  });
  const { data: results, isLoading, error } = useQuery<FormResults>({
    queryKey: ["/api/forms", id, "results"],
    enabled: !!form?.canViewResults,
    retry: false,
  });

  const dateLocale = language === "ar" ? arLocale : undefined;

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <Button asChild variant="ghost" size="sm">
        <Link href={form ? `/forms/${form.id}` : "/forms"}>
          <BackIcon className="h-4 w-4" aria-hidden="true" />
          {form ? t("forms.results.toForm") : t("forms.back")}
        </Link>
      </Button>

      {formLoading ? (
        <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
          <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
        </div>
      ) : formError || !form ? (
        <Alert variant="destructive">
          <AlertDescription>{(formError as Error | null)?.message || t("forms.notFound")}</AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="space-y-1">
            <p className="text-sm font-medium text-primary">{t("forms.results.title")}</p>
            <h1 className="text-2xl font-bold leading-snug sm:text-3xl" dir="auto">
              {form.title}
            </h1>
            {results && <p className="text-muted-foreground">{t("forms.results.count", { n: results.responseCount })}</p>}
          </div>

          {form.canManage && <ManageCard form={form} />}

          {!form.canViewResults ? (
            <Alert>
              <AlertDescription>{t("forms.results.hidden")}</AlertDescription>
            </Alert>
          ) : isLoading ? (
            <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
              <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
            </div>
          ) : error || !results ? (
            <Alert variant="destructive">
              <AlertDescription>{(error as Error | null)?.message || t("forms.loadFailed")}</AlertDescription>
            </Alert>
          ) : (
            <>
              <div className="space-y-4">
                {results.questions.map((q) => (
                  <QuestionResult key={q.questionId} q={q} />
                ))}
              </div>

              {results.respondents && results.respondents.length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Users className="h-4 w-4" aria-hidden="true" />
                      {t("forms.results.respondents")} ({results.respondents.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="max-h-96 divide-y overflow-y-auto">
                      {results.respondents.map((r, i) => (
                        <li key={r.userId ?? `v${i}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                          {r.userId ? (
                            <Link href={`/profile/${r.userId}`} className="hover:underline" dir="auto">
                              {r.name ?? "—"}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">{t("forms.results.visitor")}</span>
                          )}
                          <span className="shrink-0 text-xs text-muted-foreground">{format(new Date(r.submittedAt), "PPp", { locale: dateLocale })}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

// "2026-12-09T14:30" for <input type="datetime-local">, in the viewer's time zone
function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function ManageCard({ form }: { form: FormDetail }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [closesAt, setClosesAt] = useState(toLocalInput(form.closesAt));

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/forms"] });
    queryClient.invalidateQueries({ queryKey: ["/api/forms/pending"] });
  };

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiRequest("PATCH", `/api/forms/${form.id}`, body),
    onSuccess: () => {
      refresh();
      toast({ title: t("forms.results.saved") });
    },
    onError: (error: Error) => toast({ title: t("common.error"), description: error.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest("DELETE", `/api/forms/${form.id}`),
    onSuccess: () => {
      refresh();
      toast({ title: t("forms.results.deleted") });
      navigate("/forms");
    },
    onError: (error: Error) => toast({ title: t("common.error"), description: error.message, variant: "destructive" }),
  });

  const toggles: Array<{ key: "isOpen" | "showResults" | "isMandatory" | "allowEdits"; label: string; desc?: string; hidden?: boolean }> = [
    { key: "isOpen", label: t("forms.results.accepting") },
    { key: "showResults", label: t("forms.builder.showResults"), desc: t("forms.builder.showResults.desc") },
    { key: "isMandatory", label: t("forms.builder.mandatory"), desc: t("forms.builder.mandatory.desc") },
    { key: "allowEdits", label: t("forms.builder.allowEdits"), desc: t("forms.builder.allowEdits.desc"), hidden: form.audience === "public" },
  ];

  return (
    <Card className="border-primary/30">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{t("forms.results.manage")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {toggles
          .filter((x) => !x.hidden)
          .map((x) => (
            <div key={x.key} className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor={`manage-${x.key}`}>{x.label}</Label>
                {x.desc && <p className="text-xs text-muted-foreground">{x.desc}</p>}
              </div>
              <Switch
                id={`manage-${x.key}`}
                checked={form[x.key]}
                disabled={update.isPending}
                onCheckedChange={(v) => update.mutate({ [x.key]: v })}
                data-testid={`switch-${x.key}`}
              />
            </div>
          ))}

        <div className="space-y-2 border-t pt-4">
          <Label htmlFor="manage-closes">{t("forms.builder.closesAt")}</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="manage-closes" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} className="w-auto" />
            <Button
              variant="outline"
              disabled={update.isPending}
              onClick={() => update.mutate({ closesAt: closesAt ? new Date(closesAt).toISOString() : null })}
            >
              {t("forms.results.save")}
            </Button>
            {form.closesAt && (
              <Button
                variant="ghost"
                disabled={update.isPending}
                onClick={() => {
                  setClosesAt("");
                  update.mutate({ closesAt: null });
                }}
              >
                {t("forms.results.clearClose")}
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button asChild variant="outline">
            <a href={`/api/forms/${form.id}/export.csv`} download data-testid="link-export-csv">
              <Download className="h-4 w-4" aria-hidden="true" />
              {t("forms.results.export")}
            </a>
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={remove.isPending} data-testid="button-delete-form">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t("forms.results.delete")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("forms.results.delete")}</AlertDialogTitle>
                <AlertDialogDescription>{t("forms.results.delete.confirm")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction onClick={() => remove.mutate()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                  {t("forms.results.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}
