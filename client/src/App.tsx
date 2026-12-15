import { lazy, Suspense, useEffect, useRef } from "react";
import { Switch, Route, Redirect, Link, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { ThemeProvider, useTheme } from "@/contexts/theme";
import { AppSidebar } from "@/components/app-sidebar";
import { LanguageProvider, useI18n } from "@/lib/i18n";
import { useSiteMode } from "@/hooks/use-site-mode";
import { ClipboardList, Hourglass } from "lucide-react";
import { canCreateForms } from "@/lib/forms-types";
import AuthPage from "@/pages/auth";
import NotFound from "@/pages/not-found";

// Pages are split into separate chunks so phones only download what they open
const Home = lazy(() => import("@/pages/home"));
const ForgotPasswordPage = lazy(() => import("@/pages/forgot-password"));
const NewsPage = lazy(() => import("@/pages/news"));
const EventsPage = lazy(() => import("@/pages/events"));
const EventDetailPage = lazy(() => import("@/pages/event-detail"));
const KeysPage = lazy(() => import("@/pages/keys"));
const TeachersPage = lazy(() => import("@/pages/teachers"));
const TeacherDetailPage = lazy(() => import("@/pages/teacher-detail"));
const SchedulePage = lazy(() => import("@/pages/schedule"));
const ProfilePage = lazy(() => import("@/pages/profile"));
const SettingsPage = lazy(() => import("@/pages/settings"));
const AdminPage = lazy(() => import("@/pages/admin"));
const GradesPage = lazy(() => import("@/pages/grades"));
const GradeDetailPage = lazy(() => import("@/pages/grade-detail"));
const ClassDetailPage = lazy(() => import("@/pages/class-detail"));
const SupportPage = lazy(() => import("@/pages/support"));
const StudySourcesPage = lazy(() => import("@/pages/study-sources"));
const LegalPage = lazy(() => import("@/pages/legal"));
const AdminReportsPage = lazy(() => import("@/pages/admin-reports"));
const AdminComplaintsPage = lazy(() => import("@/pages/admin-complaints"));
const ComplaintPage = lazy(() => import("@/pages/complaint"));
const FormsPage = lazy(() => import("@/pages/forms"));
const FormBuilderPage = lazy(() => import("@/pages/form-builder"));
const FormViewPage = lazy(() => import("@/pages/form-view"));
const FormResultsPage = lazy(() => import("@/pages/form-results"));

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  isParliamentMember?: boolean;
  accountStatus?: string;
  theme?: "light" | "dark" | "system";
};

// Who may open a page. The server enforces this too; the guard just avoids showing
// admin forms with empty data to people who can't use them.
type Access = "any" | "member" | "admin" | "complaints" | "formCreator";
function canOpen(user: User, access: Access) {
  if (access === "admin") return user.role === "admin";
  if (access === "complaints") return user.role === "admin" || !!user.isParliamentMember;
  if (access === "formCreator") return canCreateForms(user);
  // Pages with students' personal details: school accounts only, never visitors
  if (access === "member") return user.role !== "visitor";
  return true;
}

// Apply the theme saved on the account once per login (so it follows the user across devices)
function useAccountTheme(user: User | undefined) {
  const { setTheme } = useTheme();
  const appliedFor = useRef<string | null>(null);
  useEffect(() => {
    if (user?.id && user.theme && appliedFor.current !== user.id) {
      appliedFor.current = user.id;
      setTheme(user.theme);
    }
  }, [user?.id, user?.theme, setTheme]);
}

function PageSpinner() {
  return (
    <div className="flex items-center justify-center min-h-[50dvh]" role="status" aria-label="Loading">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
    </div>
  );
}

// Shown to visitors while accounts are closed
function WaitingBanner() {
  const { t } = useI18n();
  return (
    <div
      className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/60 dark:text-amber-100 md:px-6"
      role="status"
      data-testid="banner-waiting-approval"
    >
      <Hourglass className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t("site.waiting.short")}</span>
      <Link href="/complaint" className="shrink-0 font-semibold underline underline-offset-2">
        {t("nav.complaint")}
      </Link>
    </div>
  );
}

// Required forms this person hasn't answered yet
function PendingFormsBanner() {
  const { t } = useI18n();
  const [location] = useLocation();
  const { data: pending = [] } = useQuery<{ id: string; title: string }[]>({
    queryKey: ["/api/forms/pending"],
    staleTime: 60_000,
  });
  // Not on the form itself
  const shown = pending.filter((f) => !location.startsWith(`/forms/${f.id}`));
  if (shown.length === 0) return null;
  const one = shown.length === 1 ? shown[0] : null;
  return (
    <div
      className="flex items-center gap-2 border-b border-primary/30 bg-primary/10 px-3 py-2 text-sm text-foreground md:px-6"
      role="status"
      data-testid="banner-pending-forms"
    >
      <ClipboardList className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        {one ? (
          <>
            {t("forms.pending.one")} <bdi className="font-medium">{one.title}</bdi>
          </>
        ) : (
          t("forms.pending.many", { n: shown.length })
        )}
      </span>
      <Link href={one ? `/forms/${one.id}` : "/forms"} className="shrink-0 font-semibold text-primary underline underline-offset-2">
        {one ? t("forms.pending.open") : t("forms.pending.all")}
      </Link>
    </div>
  );
}

function AppHeader({ showWaiting }: { showWaiting: boolean }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const [location] = useLocation();
  const { t } = useI18n();

  // Close the mobile menu after navigating
  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [location, isMobile, setOpenMobile]);

  return (
    <div className="sticky top-0 z-40 pt-[env(safe-area-inset-top)] bg-background/95 supports-[backdrop-filter]:md:bg-background/80 supports-[backdrop-filter]:md:backdrop-blur-sm">
      <header className="flex items-center gap-3 px-3 md:px-6 h-14 border-b border-border/60">
        <SidebarTrigger className="h-10 w-10" aria-label={t("menu.open")} data-testid="button-menu" />
        <h2 className="font-display text-sm font-semibold text-foreground truncate">{t("app.name")}</h2>
      </header>
      {showWaiting && <WaitingBanner />}
      <PendingFormsBanner />
    </div>
  );
}

function AuthenticatedLayout({ children, access = "any" }: { children: React.ReactNode; access?: Access }) {
  const { data: user, isLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });
  useAccountTheme(user);
  const { mode } = useSiteMode();

  if (isLoading) {
    return <PageSpinner />;
  }

  if (!user) {
    return <Redirect to="/auth" />;
  }

  if (!canOpen(user, access)) {
    return <Redirect to="/" />;
  }

  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider style={style as React.CSSProperties}>
      <div className="flex h-dvh w-full">
        <AppSidebar />
        <div className="flex flex-col flex-1 min-w-0">
          <AppHeader showWaiting={mode === "complaints" && user.role === "visitor"} />
          <main id="main-content" className="flex-1 overflow-y-auto overscroll-contain bg-background pb-[env(safe-area-inset-bottom)]">
            <Suspense fallback={<PageSpinner />}>{children}</Suspense>
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}

const protectedRoutes: Array<[string, React.ComponentType, Access?]> = [
  ["/", Home],
  ["/news", NewsPage],
  ["/events/:id", EventDetailPage],
  ["/events", EventsPage],
  ["/keys", KeysPage],
  ["/teachers/:id", TeacherDetailPage],
  ["/teachers", TeachersPage],
  ["/schedule", SchedulePage, "member"],
  ["/profile/:userId", ProfilePage, "member"],
  ["/profile", ProfilePage, "member"],
  ["/settings", SettingsPage],
  ["/admin/reports", AdminReportsPage, "admin"],
  ["/admin/complaints", AdminComplaintsPage, "complaints"],
  ["/admin", AdminPage, "admin"],
  ["/grades/:gradeNumber/:className", ClassDetailPage, "member"],
  ["/grades/:gradeNumber", GradeDetailPage],
  ["/grades", GradesPage],
  ["/forms/new", FormBuilderPage, "formCreator"],
  ["/forms/:id/results", FormResultsPage],
  ["/forms/:id", FormViewPage],
  ["/forms", FormsPage],
  ["/support", SupportPage],
  ["/study-sources", StudySourcesPage],
  ["/legal", LegalPage],
];

function Router() {
  return (
    <Switch>
      <Route path="/auth" component={AuthPage} />
      <Route path="/complaint">
        {() => (
          <Suspense fallback={<PageSpinner />}>
            <ComplaintPage />
          </Suspense>
        )}
      </Route>
      <Route path="/forgot-password">
        {() => (
          <Suspense fallback={<PageSpinner />}>
            <ForgotPasswordPage />
          </Suspense>
        )}
      </Route>
      {protectedRoutes.map(([path, Page, access]) => (
        <Route key={path} path={path}>
          {() => (
            <AuthenticatedLayout access={access}>
              <Page />
            </AuthenticatedLayout>
          )}
        </Route>
      ))}
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <LanguageProvider>
          <TooltipProvider>
            <Toaster />
            <Router />
          </TooltipProvider>
        </LanguageProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
