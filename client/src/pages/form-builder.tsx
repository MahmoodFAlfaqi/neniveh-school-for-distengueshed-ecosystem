import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ClipboardList, FileStack, Loader2, Plus, Sparkles, Trash2, Vote } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { Audience, QuestionType } from "@/lib/forms-types";

type Draft = {
  key: string;
  type: QuestionType;
  prompt: string;
  helpText: string;
  required: boolean;
  optionsText: string; // choices, or grid rows
  columnsText: string; // grid columns
  allowOther: boolean;
  scaleMin: number;
  scaleMax: number;
  lowLabel: string;
  highLabel: string;
};

const ANSWER_TYPES: QuestionType[] = ["single_choice", "multi_choice", "short_text", "paragraph", "scale", "grid"];
const POLL_TYPES: QuestionType[] = ["single_choice", "scale"];

const newKey = () => Math.random().toString(36).slice(2, 10);
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

function blank(type: QuestionType = "single_choice"): Draft {
  return {
    key: newKey(),
    type,
    prompt: "",
    helpText: "",
    required: false,
    optionsText: "",
    columnsText: "",
    allowOther: false,
    scaleMin: 1,
    scaleMax: 5,
    lowLabel: "",
    highLabel: "",
  };
}

function q(type: QuestionType, prompt: string, extra: Partial<Draft> = {}): Draft {
  return { ...blank(type), prompt, ...extra };
}

/** The canteen survey the Student Parliament first made with Google Forms, rebuilt here */
function canteenExample() {
  return {
    title: "استبيان الحانوت المدرسي 🥪",
    description:
      "هلا بيك 👋\nهذا الاستبيان من البرلمان المدرسي، وهدفه أكل أحسن وأسعار أرخص بالحانوت.\n⏱️ ياخذ دقيقتين تقريباً.\n\n🔒 ما نطلب اسمك ولا بريدك، والنتائج تنشر كأرقام عامة بدون أسماء.\n💬 جاوب بصراحة؛ الأسعار الواقعية تقنع الإدارة أكثر.",
    confirmationMessage: "شكراً إلك! 🙏 إجابتك وصلت.\nراح ننشر النتائج العامة قريباً.",
    questions: [
      q("page", "معلوماتك", { helpText: "اختار صفك وشعبتك." }),
      q("single_choice", "صفك", {
        required: true,
        optionsText: "الأول المتوسط\nالثاني المتوسط\nالثالث المتوسط\nالرابع الإعدادي\nالخامس الإعدادي\nالسادس الإعدادي",
      }),
      q("single_choice", "شعبتك", { required: true, optionsText: "أ\nب\nج\nد\nهـ\nو\nز" }),
      q("page", "شراؤك من الحانوت", { helpText: "خلي جوابك على أسبوع دوام عادي." }),
      q("single_choice", "كم يوم بالأسبوع تشتري من الحانوت؟", { required: true, optionsText: "ولا يوم\nيوم أو يومين\n3 أو 4 أيام\nكل يوم" }),
      q("single_choice", "كم تصرف بالحانوت بالأسبوع تقريباً؟ (بالدينار)", {
        required: true,
        optionsText: "لا أشتري منه\nأقل من 5,000\n5,000 – 10,000\nأكثر من 10,000",
      }),
      q("multi_choice", "شنو عادةً تشتري؟", {
        helpText: "اختار كل اللي ينطبق.",
        allowOther: true,
        optionsText: "لفات وسندويچات\nمعجنات\nشيبس وسناكات\nحلويات وشوكولاتة\nعصير\nمشروبات غازية\nماي",
      }),
      q("single_choice", "إذا ما تشتري (أو تشتري قليل)، شنو السبب الرئيسي؟", {
        allowOther: true,
        optionsText: "أجيب أكل من البيت\nالأسعار غالية\nالأكل مو زين\nالزحمة والانتظار\nما يعجبني التنوع\nأشتري عادي، ما عندي مشكلة",
      }),
      q("page", "قيّم الحانوت", { helpText: "١ = سيئ جداً، ٥ = ممتاز" }),
      q("grid", "شنو رأيك بـ...", {
        required: true,
        optionsText: "طعم الأكل\nالأسعار\nالنظافة\nالتنوع\nسرعة الخدمة والزحمة\nتعامل البايع",
        columnsText: "1\n2\n3\n4\n5",
      }),
      q("scale", "بشكل عام، شگد راضي عن الحانوت؟", { required: true, scaleMin: 1, scaleMax: 10, lowLabel: "مو راضي أبداً", highLabel: "راضي جداً" }),
      q("page", "شنو السعر المناسب؟", { helpText: "هذا أهم قسم 💡 اختار أعلى سعر تشوفه منطقي تدفعه لكل شي." }),
      q("grid", "أعلى سعر مناسب (بالدينار)", {
        required: true,
        optionsText: "لفة / سندويچ\nمعجنات (قطعة)\nشيبس\nعصير\nماي صغير",
        columnsText: "250\n500\n750\n1,000\n1,500\nأكثر",
      }),
      q("page", "اقتراحاتك", { helpText: "آخر صفحة 🎉" }),
      q("multi_choice", "شنو تحب يضيفون للحانوت؟", {
        allowOther: true,
        optionsText: "أكل صحي (سلطة، فواكه)\nأكلات حارة (فلافل، بيض...)\nفطور الصبح\nمشروبات حارة (چاي، كاكاو)\nخيارات أرخص بحجم أصغر\nعروض ووجبات كومبو",
      }),
      q("single_choice", "لو تگدر تغير شي واحد بس، شنو يكون؟", {
        required: true,
        allowOther: true,
        optionsText: "تنزيل الأسعار\nتحسين جودة الأكل\nتقليل الزحمة\nزيادة التنوع\nالنظافة",
      }),
      q("paragraph", "عندك ملاحظة أو اقتراح ثاني؟", { helpText: "اختياري، اكتب براحتك." }),
    ],
  };
}

export default function FormBuilderPage() {
  const { t, dir } = useI18n();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;

  const [kind, setKind] = useState<"form" | "poll">("form");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [audience, setAudience] = useState<Audience>("members");
  const [isMandatory, setIsMandatory] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [showResults, setShowResults] = useState(true);
  const [allowEdits, setAllowEdits] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [questions, setQuestions] = useState<Draft[]>([blank()]);
  const [problem, setProblem] = useState<string | null>(null);

  const patch = (key: string, changes: Partial<Draft>) => setQuestions((qs) => qs.map((x) => (x.key === key ? { ...x, ...changes } : x)));
  const move = (index: number, by: -1 | 1) =>
    setQuestions((qs) => {
      const to = index + by;
      if (to < 0 || to >= qs.length) return qs;
      const copy = qs.slice();
      [copy[index], copy[to]] = [copy[to], copy[index]];
      return copy;
    });
  const remove = (key: string) => setQuestions((qs) => qs.filter((x) => x.key !== key));

  const switchKind = (next: "form" | "poll") => {
    setKind(next);
    if (next === "poll") {
      // A poll is one pick-one or scale question
      const first = questions.find((x) => POLL_TYPES.includes(x.type));
      setQuestions([first ? { ...first, required: true } : { ...blank("single_choice"), required: true }]);
    }
  };

  const loadExample = () => {
    const dirty = title.trim() || questions.some((x) => x.prompt.trim());
    if (dirty && !window.confirm(t("forms.builder.example.confirm"))) return;
    const ex = canteenExample();
    setKind("form");
    setTitle(ex.title);
    setDescription(ex.description);
    setConfirmationMessage(ex.confirmationMessage);
    setQuestions(ex.questions);
    // Until accounts open, visitors are the only students who can answer
    setAudience("public");
    setIsAnonymous(true);
    setShowResults(true);
    setAllowEdits(false);
  };

  // Same rules as the server, with messages that point at the question
  const validate = (): string | null => {
    if (!title.trim()) return t("forms.builder.err.title");
    const answerable = questions.filter((x) => x.type !== "page");
    if (answerable.length === 0) return t("forms.builder.err.noQuestions");
    let n = 0;
    for (const x of questions) {
      if (x.type === "page") continue;
      n++;
      if (!x.prompt.trim()) return t("forms.builder.err.prompt", { n });
      if (x.type === "single_choice" || x.type === "multi_choice") {
        const opts = lines(x.optionsText);
        if (opts.length < 2 || new Set(opts).size !== opts.length) return t("forms.builder.err.choices", { n });
      }
      if (x.type === "grid") {
        const rows = lines(x.optionsText);
        const cols = lines(x.columnsText);
        if (!rows.length || cols.length < 2 || new Set(rows).size !== rows.length || new Set(cols).size !== cols.length) {
          return t("forms.builder.err.grid", { n });
        }
      }
      if (x.type === "scale" && (x.scaleMin >= x.scaleMax || x.scaleMax - x.scaleMin > 10)) return t("forms.builder.err.scale", { n });
    }
    if (questions.some((x) => x.type === "page" && !x.prompt.trim())) return t("forms.builder.err.prompt", { n: t("forms.type.page") });
    if (closesAt && new Date(closesAt) <= new Date()) return t("forms.builder.err.closesAt");
    return null;
  };

  const create = useMutation({
    mutationFn: async () => {
      const body = {
        title: title.trim(),
        description: description.trim() || null,
        kind,
        audience,
        isMandatory,
        isAnonymous,
        showResults,
        allowEdits: audience === "members" ? allowEdits : false,
        confirmationMessage: confirmationMessage.trim() || null,
        closesAt: closesAt ? new Date(closesAt).toISOString() : null,
        questions: questions.map((x) => ({
          type: x.type,
          prompt: x.prompt.trim(),
          helpText: x.helpText.trim() || null,
          required: x.type === "page" ? false : x.required,
          options: ["single_choice", "multi_choice", "grid"].includes(x.type) ? lines(x.optionsText) : undefined,
          columns: x.type === "grid" ? lines(x.columnsText) : undefined,
          allowOther: x.type === "single_choice" || x.type === "multi_choice" ? x.allowOther : false,
          scaleMin: x.type === "scale" ? x.scaleMin : undefined,
          scaleMax: x.type === "scale" ? x.scaleMax : undefined,
          scaleLowLabel: x.type === "scale" ? x.lowLabel.trim() || null : null,
          scaleHighLabel: x.type === "scale" ? x.highLabel.trim() || null : null,
        })),
      };
      return (await apiRequest("POST", "/api/forms", body)).json() as Promise<{ id: string }>;
    },
    onSuccess: ({ id }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/forms"] });
      queryClient.invalidateQueries({ queryKey: ["/api/forms/pending"] });
      toast({ title: t("forms.builder.published") });
      navigate(`/forms/${id}`);
    },
    onError: (error: Error) => setProblem(error.message),
  });

  const publish = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validate();
    setProblem(err);
    if (!err) create.mutate();
  };

  const isPoll = kind === "poll";
  let questionNumber = 0;

  return (
    <form onSubmit={publish} noValidate className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/forms">
          <BackIcon className="h-4 w-4" aria-hidden="true" />
          {t("forms.back")}
        </Link>
      </Button>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold sm:text-3xl">{t("forms.builder.title")}</h1>
        <Button type="button" variant="outline" size="sm" onClick={loadExample} data-testid="button-load-example">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {t("forms.builder.example")}
        </Button>
      </div>

      {/* Form or poll */}
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">{t("forms.builder.kind")}</legend>
        {(["form", "poll"] as const).map((k) => {
          const Icon = k === "poll" ? Vote : ClipboardList;
          return (
            <label
              key={k}
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors hover:bg-accent/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => switchKind(k)} className="sr-only" />
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <span>
                <span className="block font-semibold">{t(k === "poll" ? "forms.kind.poll" : "forms.kind.form")}</span>
                <span className="block text-sm text-muted-foreground">{t(k === "poll" ? "forms.builder.kind.poll.desc" : "forms.builder.kind.form.desc")}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="space-y-2">
            <Label htmlFor="form-title">{t("forms.builder.formTitle")}</Label>
            <Input id="form-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} dir="auto" data-testid="input-form-title" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="form-description">{t("forms.builder.description")}</Label>
            <Textarea id="form-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} dir="auto" />
          </div>
        </CardContent>
      </Card>

      {/* Questions */}
      <section className="space-y-3" aria-labelledby="questions-heading">
        <h2 id="questions-heading" className="text-lg font-semibold">
          {t("forms.builder.questions")}
        </h2>
        {isPoll && <p className="text-sm text-muted-foreground">{t("forms.builder.pollNote")}</p>}

        {questions.map((x, i) => {
          const isPage = x.type === "page";
          if (!isPage) questionNumber++;
          const heading = isPage ? t("forms.type.page") : t("forms.builder.questionN", { n: questionNumber });
          const types = isPoll ? POLL_TYPES : ANSWER_TYPES;
          return (
            <Card key={x.key} className={cn(isPage && "border-dashed border-primary/50 bg-primary/5")} data-testid={`draft-${i}`}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
                  {isPage && <FileStack className="h-4 w-4" aria-hidden="true" />}
                  {heading}
                </CardTitle>
                {!isPoll && (
                  <div className="flex gap-1">
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`${t("forms.builder.moveUp")}: ${heading}`}>
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => move(i, 1)} disabled={i === questions.length - 1} aria-label={`${t("forms.builder.moveDown")}: ${heading}`}>
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-destructive" onClick={() => remove(x.key)} disabled={questions.length === 1} aria-label={`${t("forms.builder.remove")}: ${heading}`}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                {isPage ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor={`p-${x.key}`}>{t("forms.builder.pageTitle")}</Label>
                      <Input id={`p-${x.key}`} value={x.prompt} onChange={(e) => patch(x.key, { prompt: e.target.value })} maxLength={500} dir="auto" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`h-${x.key}`}>{t("forms.builder.pageHelp")}</Label>
                      <Input id={`h-${x.key}`} value={x.helpText} onChange={(e) => patch(x.key, { helpText: e.target.value })} maxLength={500} dir="auto" />
                    </div>
                  </>
                ) : (
                  <QuestionEditor draft={x} types={types} onChange={(c) => patch(x.key, c)} />
                )}
              </CardContent>
            </Card>
          );
        })}

        {!isPoll && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setQuestions((qs) => [...qs, blank()])} data-testid="button-add-question">
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t("forms.builder.addQuestion")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setQuestions((qs) => [...qs, blank("page")])}>
              <FileStack className="h-4 w-4" aria-hidden="true" />
              {t("forms.builder.addPage")}
            </Button>
          </div>
        )}
      </section>

      {/* Settings */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">{t("forms.builder.settings")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t("forms.builder.audience")}</legend>
            {(["members", "public"] as const).map((a) => (
              <label
                key={a}
                className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-accent/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5"
              >
                <input type="radio" name="audience" value={a} checked={audience === a} onChange={() => setAudience(a)} className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]" />
                <span>
                  <span className="block text-sm font-medium">{t(`forms.builder.audience.${a}` as TranslationKey)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`forms.builder.audience.${a}.desc` as TranslationKey)}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {(
            [
              ["mandatory", isMandatory, setIsMandatory],
              ["anonymous", isAnonymous, setIsAnonymous],
              ["showResults", showResults, setShowResults],
              ...(audience === "members" ? ([["allowEdits", allowEdits, setAllowEdits]] as const) : []),
            ] as const
          ).map(([key, value, set]) => (
            <div key={key} className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor={`setting-${key}`}>{t(`forms.builder.${key}` as TranslationKey)}</Label>
                <p className="text-xs text-muted-foreground">{t(`forms.builder.${key}.desc` as TranslationKey)}</p>
              </div>
              <Switch id={`setting-${key}`} checked={value} onCheckedChange={set} data-testid={`switch-${key}`} />
            </div>
          ))}

          <div className="space-y-2">
            <Label htmlFor="form-closes">{t("forms.builder.closesAt")}</Label>
            <Input id="form-closes" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} className="w-auto" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="form-confirmation">{t("forms.builder.confirmation")}</Label>
            <Textarea
              id="form-confirmation"
              value={confirmationMessage}
              onChange={(e) => setConfirmationMessage(e.target.value)}
              placeholder={t("forms.builder.confirmation.placeholder")}
              maxLength={1000}
              rows={2}
              dir="auto"
            />
          </div>
        </CardContent>
      </Card>

      {problem && (
        <Alert variant="destructive" data-testid="builder-error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}

      <Button type="submit" size="lg" className="w-full" disabled={create.isPending} data-testid="button-publish-form">
        {create.isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("forms.builder.publishing")}
          </>
        ) : (
          t("forms.builder.publish")
        )}
      </Button>
    </form>
  );
}

function QuestionEditor({ draft: x, types, onChange }: { draft: Draft; types: QuestionType[]; onChange: (changes: Partial<Draft>) => void }) {
  const { t } = useI18n();
  const isChoice = x.type === "single_choice" || x.type === "multi_choice";
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[1fr_14rem]">
        <div className="space-y-2">
          <Label htmlFor={`prompt-${x.key}`}>{t("forms.builder.prompt")}</Label>
          <Input id={`prompt-${x.key}`} value={x.prompt} onChange={(e) => onChange({ prompt: e.target.value })} maxLength={500} dir="auto" data-testid="input-question-prompt" />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`type-${x.key}`}>{t("forms.builder.type")}</Label>
          <Select value={x.type} onValueChange={(v) => onChange({ type: v as QuestionType })}>
            <SelectTrigger id={`type-${x.key}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {types.map((ty) => (
                <SelectItem key={ty} value={ty}>
                  {t(`forms.type.${ty}` as TranslationKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`help-${x.key}`}>{t("forms.builder.help")}</Label>
        <Input id={`help-${x.key}`} value={x.helpText} onChange={(e) => onChange({ helpText: e.target.value })} maxLength={500} dir="auto" />
      </div>

      {isChoice && (
        <>
          <div className="space-y-2">
            <Label htmlFor={`opts-${x.key}`}>{t("forms.builder.options")}</Label>
            <Textarea id={`opts-${x.key}`} value={x.optionsText} onChange={(e) => onChange({ optionsText: e.target.value })} rows={4} dir="auto" data-testid="input-question-options" />
          </div>
          <div className="flex items-center gap-3">
            <Switch id={`other-${x.key}`} checked={x.allowOther} onCheckedChange={(v) => onChange({ allowOther: v })} />
            <Label htmlFor={`other-${x.key}`}>{t("forms.builder.allowOther")}</Label>
          </div>
        </>
      )}

      {x.type === "grid" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`rows-${x.key}`}>{t("forms.builder.rows")}</Label>
            <Textarea id={`rows-${x.key}`} value={x.optionsText} onChange={(e) => onChange({ optionsText: e.target.value })} rows={5} dir="auto" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`cols-${x.key}`}>{t("forms.builder.columns")}</Label>
            <Textarea id={`cols-${x.key}`} value={x.columnsText} onChange={(e) => onChange({ columnsText: e.target.value })} rows={5} placeholder={"1\n2\n3\n4\n5"} dir="auto" />
          </div>
        </div>
      )}

      {x.type === "scale" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex gap-3">
            <div className="space-y-2">
              <Label htmlFor={`min-${x.key}`}>{t("forms.builder.scaleFrom")}</Label>
              <Select value={String(x.scaleMin)} onValueChange={(v) => onChange({ scaleMin: Number(v) })}>
                <SelectTrigger id={`min-${x.key}`} className="w-20">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`max-${x.key}`}>{t("forms.builder.scaleTo")}</Label>
              <Select value={String(x.scaleMax)} onValueChange={(v) => onChange({ scaleMax: Number(v) })}>
                <SelectTrigger id={`max-${x.key}`} className="w-20">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`low-${x.key}`}>{t("forms.builder.lowLabel")}</Label>
            <Input id={`low-${x.key}`} value={x.lowLabel} onChange={(e) => onChange({ lowLabel: e.target.value })} maxLength={60} dir="auto" />
            <Label htmlFor={`high-${x.key}`} className="block pt-2">
              {t("forms.builder.highLabel")}
            </Label>
            <Input id={`high-${x.key}`} value={x.highLabel} onChange={(e) => onChange({ highLabel: e.target.value })} maxLength={60} dir="auto" />
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 border-t pt-4">
        <Switch id={`req-${x.key}`} checked={x.required} onCheckedChange={(v) => onChange({ required: v })} />
        <Label htmlFor={`req-${x.key}`}>{t("forms.builder.requiredQ")}</Label>
      </div>
    </>
  );
}
