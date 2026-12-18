import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { ar as arLocale } from "date-fns/locale";
import { MessageSquareWarning, RotateCcw, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUser } from "@/hooks/use-user";
import { useI18n, type TranslationKey } from "@/lib/i18n";

type Status = "new" | "reviewing" | "resolved" | "dismissed";
const STATUSES: Status[] = ["new", "reviewing", "resolved", "dismissed"];

type Complaint = {
  id: string;
  category: string;
  subject: string | null;
  message: string;
  grade: number | null;
  status: Status;
  adminNotes: string | null;
  createdAt: string;
};

const statusStyle: Record<Status, string> = {
  new: "bg-primary text-primary-foreground",
  reviewing: "bg-amber-500 text-amber-950",
  resolved: "bg-green-600 text-white dark:bg-green-500 dark:text-green-950",
  dismissed: "bg-muted text-muted-foreground",
};

function ComplaintCard({ complaint, canEdit }: { complaint: Complaint; canEdit: boolean }) {
  const { t, language } = useI18n();
  const { toast } = useToast();
  const [notes, setNotes] = useState(complaint.adminNotes ?? "");

  const update = useMutation({
    mutationFn: (body: { status?: Status; adminNotes?: string }) => apiRequest("PATCH", `/api/complaints/${complaint.id}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/complaints"] }),
    onError: (error: Error) => toast({ title: t("common.error"), description: error.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest("DELETE", `/api/complaints/${complaint.id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/complaints"] }),
    onError: (error: Error) => toast({ title: t("common.error"), description: error.message, variant: "destructive" }),
  });

  const when = formatDistanceToNow(new Date(complaint.createdAt), {
    addSuffix: true,
    locale: language === "ar" ? arLocale : undefined,
  });

  return (
    <Card className="content-auto" data-testid={`complaint-${complaint.id}`}>
      <CardHeader className="space-y-2 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={statusStyle[complaint.status]}>{t(`complaints.status.${complaint.status}` as TranslationKey)}</Badge>
          <Badge variant="outline">{t(`complaint.cat.${complaint.category}` as TranslationKey)}</Badge>
          {complaint.grade && <Badge variant="outline">{t("complaint.grade.n", { n: complaint.grade })}</Badge>}
          <span className="ms-auto text-xs text-muted-foreground" title={new Date(complaint.createdAt).toLocaleString()}>
            {when}
          </span>
        </div>
        {complaint.subject && <h2 className="text-lg leading-snug">{complaint.subject}</h2>}
      </CardHeader>
      <CardContent className="space-y-4">
        {/* dir="auto": each complaint may be Arabic or English regardless of the UI language */}
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" dir="auto">
          {complaint.message}
        </p>

        {canEdit ? (
          <div className="space-y-3 border-t pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={complaint.status} onValueChange={(status) => update.mutate({ status: status as Status })}>
                <SelectTrigger className="w-44" aria-label="Status" data-testid={`select-status-${complaint.id}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`complaints.status.${s}` as TranslationKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="sm"
                className="ms-auto text-destructive"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(t("complaints.delete.confirm"))) remove.mutate();
                }}
                data-testid={`button-delete-${complaint.id}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t("complaints.delete")}
              </Button>
            </div>
            <div className="space-y-2">
              <label htmlFor={`notes-${complaint.id}`} className="text-sm font-medium">
                {t("complaints.notes")}
              </label>
              <Textarea id={`notes-${complaint.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
              <Button
                size="sm"
                variant="outline"
                disabled={update.isPending || notes === (complaint.adminNotes ?? "")}
                onClick={() => update.mutate({ adminNotes: notes })}
              >
                {t("complaints.notes.save")}
              </Button>
            </div>
          </div>
        ) : (
          complaint.adminNotes && (
            <div className="rounded-md bg-muted p-3 text-sm">
              <span className="font-medium">{t("complaints.notes")}: </span>
              <span className="whitespace-pre-wrap" dir="auto">{complaint.adminNotes}</span>
            </div>
          )
        )}
      </CardContent>
    </Card>
  );
}

export default function AdminComplaintsPage() {
  const { t } = useI18n();
  const { user } = useUser();
  const [filter, setFilter] = useState<Status | "all">("all");
  const canEdit = user?.role === "admin";

  const { data: complaints = [], isLoading, error } = useQuery<Complaint[]>({
    queryKey: ["/api/complaints"],
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: complaints.length };
    for (const s of STATUSES) c[s] = complaints.filter((x) => x.status === s).length;
    return c;
  }, [complaints]);

  const shown = filter === "all" ? complaints : complaints.filter((c) => c.status === filter);

  const { toast } = useToast();
  const resetLimit = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/admin/complaints/reset-limit")).json() as Promise<{ released: number }>,
    onSuccess: ({ released }) => toast({ title: t("complaints.reset.done", { n: released }) }),
    onError: (error: Error) => toast({ title: t("common.error"), description: error.message, variant: "destructive" }),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <MessageSquareWarning className="h-6 w-6" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">{t("complaints.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("complaints.subtitle")}</p>
        </div>
        {canEdit && (
          <Button
            variant="outline"
            size="sm"
            className="ms-auto shrink-0"
            disabled={resetLimit.isPending}
            onClick={() => {
              if (window.confirm(t("complaints.reset.confirm"))) resetLimit.mutate();
            }}
            data-testid="button-reset-complaint-limit"
          >
            <RotateCcw className="me-1 h-4 w-4" aria-hidden="true" />
            {t("complaints.reset")}
          </Button>
        )}
      </div>

      {!canEdit && user && (
        <Alert>
          <AlertDescription>{t("complaints.readOnly")}</AlertDescription>
        </Alert>
      )}

      <Tabs value={filter} onValueChange={(v) => setFilter(v as Status | "all")}>
        <TabsList className="h-auto flex-wrap">
          {(["all", ...STATUSES] as const).map((s) => (
            <TabsTrigger key={s} value={s} data-testid={`tab-${s}`}>
              {s === "all" ? t("complaints.filter.all") : t(`complaints.status.${s}` as TranslationKey)} ({counts[s] ?? 0})
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {isLoading ? (
        <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
        </div>
      ) : error ? (
        <Alert variant="destructive">
          <AlertDescription>{(error as Error).message}</AlertDescription>
        </Alert>
      ) : shown.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">{t("complaints.empty")}</p>
      ) : (
        <div className="space-y-4">
          {shown.map((c) => (
            <ComplaintCard key={c.id} complaint={c} canEdit={canEdit} />
          ))}
        </div>
      )}
    </div>
  );
}
