import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ar as arLocale } from "date-fns/locale";
import { BarChart3, ClipboardList, Plus, Vote } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useUser } from "@/hooks/use-user";
import { useI18n } from "@/lib/i18n";
import { canCreateForms, type FormListItem } from "@/lib/forms-types";

export default function FormsPage() {
  const { t, language } = useI18n();
  const { user } = useUser();
  const canCreate = canCreateForms(user);

  const { data: forms = [], isLoading, error } = useQuery<FormListItem[]>({
    queryKey: ["/api/forms"],
    staleTime: 30_000,
  });

  const dateLocale = language === "ar" ? arLocale : undefined;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ClipboardList className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold sm:text-3xl">{t("forms.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("forms.subtitle")}</p>
        </div>
        {canCreate && (
          <Button asChild data-testid="button-new-form">
            <Link href="/forms/new">
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t("forms.new")}
            </Link>
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10" role="status" aria-label={t("common.loading")}>
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
        </div>
      ) : error ? (
        <Alert variant="destructive">
          <AlertDescription>{(error as Error).message || t("forms.loadFailed")}</AlertDescription>
        </Alert>
      ) : forms.length === 0 ? (
        <div className="space-y-1 py-12 text-center text-muted-foreground">
          <p>{t("forms.empty")}</p>
          {canCreate && <p className="text-sm">{t("forms.empty.creator")}</p>}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {forms.map((f) => {
            const KindIcon = f.kind === "poll" ? Vote : ClipboardList;
            return (
              <li key={f.id}>
                <Card className="flex h-full flex-col" data-testid={`form-${f.id}`}>
                  <CardHeader className="space-y-2 pb-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary" className="gap-1">
                        <KindIcon className="h-3 w-3" aria-hidden="true" />
                        {t(f.kind === "poll" ? "forms.kind.poll" : "forms.kind.form")}
                      </Badge>
                      {f.isMandatory && !f.closed && <Badge className="bg-amber-500 text-amber-950 hover:bg-amber-500">{t("forms.badge.mandatory")}</Badge>}
                      <Badge variant="outline">{t(f.audience === "public" ? "forms.badge.public" : "forms.badge.members")}</Badge>
                      {f.isAnonymous && <Badge variant="outline">{t("forms.badge.anonymous")}</Badge>}
                      {f.closed && <Badge variant="outline" className="text-muted-foreground">{t("forms.badge.closed")}</Badge>}
                      {f.hasResponded && <Badge className="bg-green-600 text-white hover:bg-green-600 dark:bg-green-500 dark:text-green-950">{t("forms.badge.answered")}</Badge>}
                    </div>
                    <h2 className="text-lg font-semibold leading-snug" dir="auto">
                      <Link href={`/forms/${f.id}`} className="hover:underline">
                        {f.title}
                      </Link>
                    </h2>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3">
                    {f.description && (
                      <p className="line-clamp-3 whitespace-pre-line text-sm text-muted-foreground" dir="auto">
                        {f.description}
                      </p>
                    )}
                    <p className="mt-auto text-xs text-muted-foreground">
                      {[
                        f.creatorName ? t("forms.by", { name: f.creatorName }) : null,
                        t("forms.responses", { n: f.responseCount }),
                        f.closesAt && !f.closed ? t("forms.closes", { date: format(new Date(f.closesAt), "PPp", { locale: dateLocale }) }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button asChild size="sm" variant={f.canAnswer ? "default" : "outline"}>
                        <Link href={`/forms/${f.id}`} data-testid={`link-form-${f.id}`}>
                          {f.canAnswer ? t("forms.answer") : t("forms.view")}
                        </Link>
                      </Button>
                      {(f.hasResponded || f.closed) && (
                        <Button asChild size="sm" variant="ghost">
                          <Link href={`/forms/${f.id}/results`}>
                            <BarChart3 className="h-4 w-4" aria-hidden="true" />
                            {t("forms.results")}
                          </Link>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
