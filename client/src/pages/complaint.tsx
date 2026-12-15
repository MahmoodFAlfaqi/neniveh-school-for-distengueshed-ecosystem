import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle2, Info, Loader2, MessageSquareWarning, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PublicToolbar } from "@/components/PublicToolbar";
import { getQueryFn } from "@/lib/queryClient";
import { solveChallenge } from "@/lib/pow";
import { useI18n, type TranslationKey } from "@/lib/i18n";

const CATEGORIES = ["academic", "teachers", "facilities", "safety", "administration", "other"] as const;
const MIN_LENGTH = 20;
const MAX_LENGTH = 4000;

type ChallengeResponse =
  | { alreadySent: true }
  | { alreadySent: false; challenge: string; bits: number; minFillMs: number };

type Phase = "loading" | "form" | "sending" | "sent" | "already" | "loadError";

export default function ComplaintPage() {
  const { t, dir } = useI18n();
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<string>("");
  const [grade, setGrade] = useState<string>("none");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState(""); // honeypot

  // Is someone signed in? Decides where "Back" goes.
  const { data: me } = useQuery<{ role: string } | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
  });

  // The proof of work starts as soon as the challenge arrives, while the person types
  const work = useRef<{ challenge: string; solution: Promise<string>; abort: AbortController } | null>(null);

  const loadChallenge = useCallback(async () => {
    work.current?.abort.abort();
    work.current = null;
    try {
      const res = await fetch("/api/complaints/challenge", { credentials: "include", cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data: ChallengeResponse = await res.json();
      if (data.alreadySent) {
        setPhase("already");
        return;
      }
      const abort = new AbortController();
      const solution = solveChallenge(data.challenge, data.bits, abort.signal);
      solution.catch(() => {}); // aborted or replaced; handled at submit time
      work.current = { challenge: data.challenge, solution, abort };
      setPhase((p) => (p === "loading" || p === "loadError" ? "form" : p));
    } catch {
      setPhase((p) => (p === "loading" ? "loadError" : p));
    }
  }, []);

  useEffect(() => {
    loadChallenge();
    return () => work.current?.abort.abort();
  }, [loadChallenge]);

  const trimmedLength = message.trim().length;
  const canSend = !!category && trimmedLength >= MIN_LENGTH && trimmedLength <= MAX_LENGTH && phase === "form";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    setError(null);
    setPhase("sending");
    try {
      if (!work.current) {
        await loadChallenge();
        if (!work.current) {
          // loadChallenge may have switched to "already"; only fall back to the form if not
          setPhase((p) => (p === "sending" ? "form" : p));
          setError(t("complaint.loadFailed"));
          return;
        }
      }
      const { challenge, solution } = work.current;
      const answer = await solution;
      const res = await fetch("/api/complaints", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          grade: grade === "none" ? null : Number(grade),
          subject: subject.trim(),
          message: message.trim(),
          website,
          challenge,
          solution: answer,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setPhase("sent");
        return;
      }
      if (res.status === 409) {
        setPhase("already");
        return;
      }
      // Each challenge is single-use: get a fresh one so the next try can go through
      work.current = null;
      setPhase("form");
      setError(body?.message || t("complaint.failed"));
      loadChallenge();
    } catch (err) {
      setPhase("form");
      setError(err instanceof Error && err.message ? err.message : t("complaint.failed"));
      work.current = null;
      loadChallenge();
    }
  };

  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;
  const backHref = me ? "/" : "/auth";

  return (
    <div className="min-h-dvh bg-gradient-to-br from-background via-background to-primary/5 px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href={backHref} data-testid="link-back">
              <BackIcon className="h-4 w-4" aria-hidden="true" />
              {t("complaint.back")}
            </Link>
          </Button>
          <PublicToolbar />
        </div>

        <Card className="shadow-lg">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <MessageSquareWarning className="h-6 w-6" aria-hidden="true" />
              </div>
              <CardTitle className="text-2xl">{t("complaint.title")}</CardTitle>
            </div>
            <CardDescription className="pt-2">{t("complaint.subtitle")}</CardDescription>
          </CardHeader>

          <CardContent>
            {phase === "loading" && (
              <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
                <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
              </div>
            )}

            {phase === "loadError" && (
              <div className="space-y-4 py-4 text-center">
                <p className="text-sm text-muted-foreground">{t("complaint.loadFailed")}</p>
                <Button
                  onClick={() => {
                    setPhase("loading");
                    loadChallenge();
                  }}
                >
                  {t("complaint.retry")}
                </Button>
              </div>
            )}

            {phase === "sent" && (
              <div className="space-y-3 py-6 text-center" role="status" data-testid="complaint-sent">
                <CheckCircle2 className="mx-auto h-12 w-12 text-green-600 dark:text-green-400" aria-hidden="true" />
                <h2 className="text-xl">{t("complaint.sent.title")}</h2>
                <p className="text-sm text-muted-foreground">{t("complaint.sent.desc")}</p>
              </div>
            )}

            {phase === "already" && (
              <div className="space-y-3 py-6 text-center" data-testid="complaint-already">
                <ShieldCheck className="mx-auto h-12 w-12 text-primary" aria-hidden="true" />
                <h2 className="text-xl">{t("complaint.already.title")}</h2>
                <p className="text-sm text-muted-foreground">{t("complaint.already.desc")}</p>
              </div>
            )}

            {(phase === "form" || phase === "sending") && (
              <form onSubmit={submit} className="space-y-5" noValidate>
                <Alert>
                  <Info className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription className="text-sm">{t("complaint.once")}</AlertDescription>
                </Alert>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="complaint-category">{t("complaint.category")}</Label>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger id="complaint-category" data-testid="select-category" aria-required="true">
                        <SelectValue placeholder={t("complaint.category.placeholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        {CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`complaint.cat.${c}` as TranslationKey)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="complaint-grade">{t("complaint.grade")}</Label>
                    <Select value={grade} onValueChange={setGrade}>
                      <SelectTrigger id="complaint-grade" data-testid="select-grade">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{t("complaint.grade.none")}</SelectItem>
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <SelectItem key={n} value={String(n)}>
                            {t("complaint.grade.n", { n })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="complaint-subject">{t("complaint.subject")}</Label>
                  <Input
                    id="complaint-subject"
                    value={subject}
                    maxLength={120}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder={t("complaint.subject.placeholder")}
                    autoComplete="off"
                    data-testid="input-subject"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="complaint-message">{t("complaint.message")}</Label>
                  <Textarea
                    id="complaint-message"
                    value={message}
                    maxLength={MAX_LENGTH}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={t("complaint.message.placeholder")}
                    rows={7}
                    required
                    aria-describedby="complaint-count"
                    data-testid="input-message"
                  />
                  <p id="complaint-count" className="text-xs text-muted-foreground" aria-live="polite">
                    {trimmedLength < MIN_LENGTH
                      ? t("complaint.minChars", { n: MIN_LENGTH - trimmedLength })
                      : t("complaint.chars", { n: message.length })}
                  </p>
                </div>

                {/* Honeypot: hidden from people and screen readers; bots tend to fill it */}
                <div aria-hidden="true" style={{ position: "absolute", width: 1, height: 1, margin: -1, padding: 0, border: 0, overflow: "hidden", clip: "rect(0 0 0 0)", clipPath: "inset(50%)", whiteSpace: "nowrap" }}>
                  <label htmlFor="complaint-website">Website</label>
                  <input
                    id="complaint-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                </div>

                {error && (
                  <Alert variant="destructive" data-testid="complaint-error">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" className="w-full" disabled={!canSend} data-testid="button-send-complaint">
                  {phase === "sending" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      {t("complaint.checking")}
                    </>
                  ) : (
                    t("complaint.send")
                  )}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
