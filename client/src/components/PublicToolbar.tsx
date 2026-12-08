import { Moon, Sun, Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/contexts/theme";
import { useI18n } from "@/lib/i18n";

/** Language and light/dark switches for pages people see before signing in */
export function PublicToolbar() {
  const { resolvedMode, setTheme } = useTheme();
  const { language, setLanguage, t } = useI18n();
  const isDark = resolvedMode === "dark";

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setLanguage(language === "ar" ? "en" : "ar")}
        aria-label={t("common.language")}
        data-testid="button-toggle-language"
      >
        <Languages className="h-4 w-4" aria-hidden="true" />
        <span>{language === "ar" ? "English" : "العربية"}</span>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setTheme(isDark ? "light" : "dark")}
        aria-label={isDark ? t("settings.theme.light") : t("settings.theme.dark")}
        data-testid="button-toggle-theme"
      >
        {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
      </Button>
    </div>
  );
}
