import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

/** Light/dark mode (saved on the account too) */
export type Theme = "light" | "dark" | "system";

/** Color palettes; each has a light and a dark version in index.css */
export const PALETTES = ["royal", "ocean", "forest", "sunset", "rose", "graphite", "sand"] as const;
export type Palette = (typeof PALETTES)[number];

/** Swatches for the picker: primary / secondary / accent in light mode */
export const PALETTE_SWATCHES: Record<Palette, { name: { en: string; ar: string }; colors: [string, string, string] }> = {
  royal: { name: { en: "Royal", ar: "ملكي" }, colors: ["#7c3aed", "#0ea5e9", "#dc4a1f"] },
  ocean: { name: { en: "Ocean", ar: "محيط" }, colors: ["#0369a1", "#0d9488", "#e11d74"] },
  forest: { name: { en: "Forest", ar: "غابة" }, colors: ["#15803d", "#65a30d", "#c2410c"] },
  sunset: { name: { en: "Sunset", ar: "غروب" }, colors: ["#c2410c", "#d97706", "#be185d"] },
  rose: { name: { en: "Rose", ar: "وردي" }, colors: ["#be185d", "#9333ea", "#0e7490"] },
  graphite: { name: { en: "Graphite", ar: "رمادي" }, colors: ["#334155", "#64748b", "#2563eb"] },
  sand: { name: { en: "Sand (easy reading)", ar: "رملي (قراءة مريحة)" }, colors: ["#8a5a1c", "#4d7c0f", "#b45309"] },
};

interface ThemeContextType {
  /** Chosen mode, may be "system" */
  theme: Theme;
  /** What is actually showing */
  resolvedMode: "light" | "dark";
  palette: Palette;
  highContrast: boolean;
  amoled: boolean;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
  setPalette: (palette: Palette) => void;
  setHighContrast: (on: boolean) => void;
  setAmoled: (on: boolean) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function getSystemTheme(): "light" | "dark" {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage can be blocked (private mode)
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    const stored = read("theme");
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
  });
  const [palette, setPaletteState] = useState<Palette>(() => {
    const stored = read("palette");
    return (PALETTES as readonly string[]).includes(stored ?? "") ? (stored as Palette) : "royal";
  });
  const [highContrast, setHighContrastState] = useState(() => read("highContrast") === "true");
  const [amoled, setAmoledState] = useState(() => read("amoled") === "true");
  const [systemMode, setSystemMode] = useState<"light" | "dark">(getSystemTheme);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => setSystemMode(getSystemTheme());
    mediaQuery.addEventListener("change", handler);
    return () => mediaQuery.removeEventListener("change", handler);
  }, []);

  const resolvedMode = theme === "system" ? systemMode : theme;

  useEffect(() => {
    write("theme", theme);
    write("palette", palette);
    write("highContrast", String(highContrast));
    write("amoled", String(amoled));

    const root = document.documentElement;
    // Colors fade into each other instead of snapping (skipped for reduced motion in CSS)
    root.classList.add("theme-transition");
    root.classList.toggle("dark", resolvedMode === "dark");
    root.dataset.palette = palette;
    root.dataset.contrast = highContrast ? "high" : "normal";
    root.dataset.amoled = amoled ? "true" : "false";

    // Keep the phone's browser bar the same color as the page
    const bg = getComputedStyle(root).getPropertyValue("--background").trim();
    if (bg) {
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
        meta.setAttribute("content", `hsl(${bg.replace(/ /g, ", ")})`);
      });
    }
    const timer = window.setTimeout(() => root.classList.remove("theme-transition"), 350);
    return () => window.clearTimeout(timer);
  }, [theme, resolvedMode, palette, highContrast, amoled]);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === "light" ? "dark" : prev === "dark" ? "system" : "light"));
  }, []);

  const value = useMemo<ThemeContextType>(
    () => ({
      theme,
      resolvedMode,
      palette,
      highContrast,
      amoled,
      toggleTheme,
      setTheme: setThemeState,
      setPalette: setPaletteState,
      setHighContrast: setHighContrastState,
      setAmoled: setAmoledState,
    }),
    [theme, resolvedMode, palette, highContrast, amoled, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
