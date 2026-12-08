import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getQueryFn } from "@/lib/queryClient";

export type Language = "en" | "ar";

const en = {
  "app.name": "School Community Ecosystem",
  "app.short": "School Community",
  "app.tagline": "Connected & Engaged",
  "menu.open": "Open navigation menu",
  "nav.section.navigation": "Navigation",
  "nav.section.administration": "Administration",
  "nav.section.account": "Account",
  "nav.home": "Home",
  "nav.news": "News",
  "nav.grades": "Grades",
  "nav.events": "Events",
  "nav.teachers": "Teachers",
  "nav.schedule": "Schedule",
  "nav.studySources": "Study Sources",
  "nav.admin": "Admin Management",
  "nav.reports": "Reports",
  "nav.profile": "Profile",
  "nav.settings": "Settings",
  "nav.support": "Support",
  "nav.logout": "Logout",
  "nav.loggedOut": "Logged out successfully",
  "role.student": "student",
  "role.admin": "admin",
  "role.teacher": "teacher",
  "role.visitor": "visitor",
  "settings.title": "Settings",
  "settings.subtitle": "Manage your preferences and account settings",
  "settings.language.title": "Language",
  "settings.language.desc": "Choose your preferred language",
  "settings.language.label": "Interface Language",
  "settings.language.current": "Currently: {value}",
  "settings.theme.title": "Theme",
  "settings.theme.desc": "Choose your preferred color scheme",
  "settings.theme.label": "Appearance",
  "settings.theme.current": "Currently using {value} mode",
  "settings.theme.light": "Light",
  "settings.theme.dark": "Dark",
  "settings.theme.system": "System",
  "settings.keys.title": "Digital Keys",
  "settings.keys.desc": "Manage your access keys and permissions",
  "settings.keys.button": "Manage Keys",
  "settings.legal.title": "Legal & Terms",
  "settings.legal.desc": "View our terms of service and privacy policy",
  "settings.legal.button": "View Terms of Service",
  "settings.saved.title": "Preferences updated",
  "settings.saved.desc": "Your settings have been saved.",
  "settings.saved.error": "Failed to update preferences",
  "password.title": "Change Password",
  "password.desc": "Use at least 8 characters. Other devices that stayed signed in will be signed out.",
  "password.current": "Current password",
  "password.new": "New password",
  "password.confirm": "Repeat new password",
  "password.mismatch": "Passwords don't match",
  "password.save": "Change password",
  "password.saving": "Saving...",
  "password.done": "Password changed",
  "password.failed": "Couldn't change password",
  "common.error": "Error",
  "common.loading": "Loading",
  "nav.complaint": "Send a complaint",
  "nav.complaints": "Complaints",
  "role.parliament": "Student Parliament",
  "parliament.badge": "Parliament",
  "parliament.title": "Student Parliament member",
  "site.waiting.title": "Waiting for principal's approval",
  "site.waiting.desc": "Accounts open once the principal approves the site. Until then you can look around as a visitor, or send an anonymous complaint.",
  "site.waiting.short": "Waiting for principal's approval: the site is view-only for now.",
  "auth.visitor.title": "Enter as a visitor",
  "auth.visitor.desc": "Look around (view-only)",
  "auth.visitor.entering": "Entering...",
  "auth.complaint.title": "Send an anonymous complaint",
  "auth.complaint.desc": "No account, no name. One per connection.",
  "auth.staff": "Staff sign-in",
  "complaint.title": "Send a complaint",
  "complaint.subtitle": "Anonymous: we don't ask for your name, email or account. The school administration reads every complaint.",
  "complaint.category": "What is it about?",
  "complaint.category.placeholder": "Choose...",
  "complaint.cat.academic": "Lessons & exams",
  "complaint.cat.teachers": "Teachers",
  "complaint.cat.facilities": "Building & facilities",
  "complaint.cat.safety": "Bullying & safety",
  "complaint.cat.administration": "Administration",
  "complaint.cat.other": "Something else",
  "complaint.grade": "Grade (optional)",
  "complaint.grade.none": "Prefer not to say",
  "complaint.grade.n": "Grade {n}",
  "complaint.subject": "Short title (optional)",
  "complaint.subject.placeholder": "e.g. Broken fans in grade 3 classrooms",
  "complaint.message": "Your complaint",
  "complaint.message.placeholder": "Describe what happened, where and when. Don't include names or phone numbers if you want to stay anonymous.",
  "complaint.chars": "{n} / 4000",
  "complaint.minChars": "At least 20 characters ({n} more)",
  "complaint.once": "Only one complaint is accepted per internet connection, so include everything you want to say.",
  "complaint.send": "Send complaint",
  "complaint.sending": "Sending...",
  "complaint.checking": "Checking you're not a bot...",
  "complaint.sent.title": "Complaint received",
  "complaint.sent.desc": "Thank you. The administration will review it.",
  "complaint.already.title": "Already received",
  "complaint.already.desc": "A complaint has already been sent from this internet connection. Only one is accepted per connection to keep out spam.",
  "complaint.failed": "Couldn't send",
  "complaint.loadFailed": "Couldn't load the form. Check your connection and try again.",
  "complaint.retry": "Try again",
  "complaint.back": "Back",
  "complaints.title": "Complaints",
  "complaints.subtitle": "Anonymous complaints sent from the public form.",
  "complaints.empty": "No complaints yet.",
  "complaints.filter.all": "All",
  "complaints.status.new": "New",
  "complaints.status.reviewing": "Reviewing",
  "complaints.status.resolved": "Resolved",
  "complaints.status.dismissed": "Dismissed",
  "complaints.notes": "Admin notes",
  "complaints.notes.save": "Save notes",
  "complaints.delete": "Delete",
  "complaints.delete.confirm": "Delete this complaint? This also lets that connection send a new one.",
  "complaints.readOnly": "You can read complaints. Only admins can change them.",
  "common.language": "Language",
  "settings.palette.title": "Color theme",
  "settings.palette.desc": "Pick the colors for the whole site. Each one has a light and a dark version.",
  "settings.contrast.title": "High contrast",
  "settings.contrast.desc": "Stronger text and borders for easier reading.",
  "settings.amoled.title": "Pure black in dark mode",
  "settings.amoled.desc": "Saves battery on phones with OLED screens.",
  "settings.theme.contrast": "High contrast",
} as const;

export type TranslationKey = keyof typeof en;

const ar: Record<TranslationKey, string> = {
  "app.name": "مجتمع المدرسة",
  "app.short": "مجتمع المدرسة",
  "app.tagline": "متصلون ومتفاعلون",
  "menu.open": "فتح قائمة التنقل",
  "nav.section.navigation": "التنقل",
  "nav.section.administration": "الإدارة",
  "nav.section.account": "الحساب",
  "nav.home": "الرئيسية",
  "nav.news": "الأخبار",
  "nav.grades": "الصفوف",
  "nav.events": "الفعاليات",
  "nav.teachers": "المعلمون",
  "nav.schedule": "الجدول",
  "nav.studySources": "المصادر الدراسية",
  "nav.admin": "إدارة النظام",
  "nav.reports": "البلاغات",
  "nav.profile": "الملف الشخصي",
  "nav.settings": "الإعدادات",
  "nav.support": "الدعم",
  "nav.logout": "تسجيل الخروج",
  "nav.loggedOut": "تم تسجيل الخروج بنجاح",
  "role.student": "طالب",
  "role.admin": "مشرف",
  "role.teacher": "معلم",
  "role.visitor": "زائر",
  "settings.title": "الإعدادات",
  "settings.subtitle": "إدارة تفضيلاتك وإعدادات حسابك",
  "settings.language.title": "اللغة",
  "settings.language.desc": "اختر لغتك المفضلة",
  "settings.language.label": "لغة الواجهة",
  "settings.language.current": "الحالية: {value}",
  "settings.theme.title": "المظهر",
  "settings.theme.desc": "اختر نظام الألوان المفضل",
  "settings.theme.label": "المظهر",
  "settings.theme.current": "الوضع الحالي: {value}",
  "settings.theme.light": "فاتح",
  "settings.theme.dark": "داكن",
  "settings.theme.system": "حسب النظام",
  "settings.keys.title": "المفاتيح الرقمية",
  "settings.keys.desc": "إدارة مفاتيح الوصول والصلاحيات",
  "settings.keys.button": "إدارة المفاتيح",
  "settings.legal.title": "الشروط والأحكام",
  "settings.legal.desc": "عرض شروط الخدمة وسياسة الخصوصية",
  "settings.legal.button": "عرض شروط الخدمة",
  "settings.saved.title": "تم تحديث التفضيلات",
  "settings.saved.desc": "تم حفظ إعداداتك.",
  "settings.saved.error": "تعذّر تحديث التفضيلات",
  "password.title": "تغيير كلمة المرور",
  "password.desc": "استخدم 8 أحرف على الأقل. سيتم تسجيل خروج الأجهزة الأخرى التي بقيت متصلة.",
  "password.current": "كلمة المرور الحالية",
  "password.new": "كلمة المرور الجديدة",
  "password.confirm": "أعد كتابة كلمة المرور الجديدة",
  "password.mismatch": "كلمتا المرور غير متطابقتين",
  "password.save": "تغيير كلمة المرور",
  "password.saving": "جارٍ الحفظ...",
  "password.done": "تم تغيير كلمة المرور",
  "password.failed": "تعذّر تغيير كلمة المرور",
  "common.error": "خطأ",
  "common.loading": "جارٍ التحميل",
  "nav.complaint": "إرسال شكوى",
  "nav.complaints": "الشكاوى",
  "role.parliament": "البرلمان الطلابي",
  "parliament.badge": "البرلمان",
  "parliament.title": "عضو في البرلمان الطلابي",
  "site.waiting.title": "بانتظار موافقة المدير",
  "site.waiting.desc": "ستُفتح الحسابات بعد موافقة مدير المدرسة على الموقع. حتى ذلك الحين يمكنك التصفح كزائر، أو إرسال شكوى بدون ذكر اسمك.",
  "site.waiting.short": "بانتظار موافقة المدير: الموقع للعرض فقط حالياً.",
  "auth.visitor.title": "الدخول كزائر",
  "auth.visitor.desc": "تصفح الموقع (للعرض فقط)",
  "auth.visitor.entering": "جارٍ الدخول...",
  "auth.complaint.title": "إرسال شكوى بدون اسم",
  "auth.complaint.desc": "بدون حساب أو اسم. شكوى واحدة لكل اتصال.",
  "auth.staff": "دخول الإدارة",
  "complaint.title": "إرسال شكوى",
  "complaint.subtitle": "بدون اسم: لا نطلب اسمك أو بريدك أو حسابك. تقرأ إدارة المدرسة كل شكوى.",
  "complaint.category": "عن ماذا الشكوى؟",
  "complaint.category.placeholder": "اختر...",
  "complaint.cat.academic": "الدروس والامتحانات",
  "complaint.cat.teachers": "المعلمون",
  "complaint.cat.facilities": "المبنى والمرافق",
  "complaint.cat.safety": "التنمر والسلامة",
  "complaint.cat.administration": "الإدارة",
  "complaint.cat.other": "شيء آخر",
  "complaint.grade": "الصف (اختياري)",
  "complaint.grade.none": "أفضّل عدم الذكر",
  "complaint.grade.n": "الصف {n}",
  "complaint.subject": "عنوان قصير (اختياري)",
  "complaint.subject.placeholder": "مثال: المراوح معطلة في صفوف الثالث",
  "complaint.message": "شكواك",
  "complaint.message.placeholder": "اشرح ما حدث وأين ومتى. لا تكتب أسماء أو أرقام هواتف إذا أردت أن تبقى مجهول الهوية.",
  "complaint.chars": "{n} / 4000",
  "complaint.minChars": "20 حرفاً على الأقل (بقي {n})",
  "complaint.once": "تُقبل شكوى واحدة فقط لكل اتصال إنترنت، لذا اكتب كل ما تريد قوله.",
  "complaint.send": "إرسال الشكوى",
  "complaint.sending": "جارٍ الإرسال...",
  "complaint.checking": "نتحقق من أنك لست برنامجاً آلياً...",
  "complaint.sent.title": "تم استلام الشكوى",
  "complaint.sent.desc": "شكراً لك. ستراجعها الإدارة.",
  "complaint.already.title": "تم الاستلام مسبقاً",
  "complaint.already.desc": "تم إرسال شكوى من اتصال الإنترنت هذا من قبل. نقبل شكوى واحدة فقط لكل اتصال لمنع الرسائل المزعجة.",
  "complaint.failed": "تعذّر الإرسال",
  "complaint.loadFailed": "تعذّر تحميل النموذج. تحقق من الاتصال وحاول مرة أخرى.",
  "complaint.retry": "حاول مرة أخرى",
  "complaint.back": "رجوع",
  "complaints.title": "الشكاوى",
  "complaints.subtitle": "الشكاوى المرسلة بدون اسم من النموذج العام.",
  "complaints.empty": "لا توجد شكاوى بعد.",
  "complaints.filter.all": "الكل",
  "complaints.status.new": "جديدة",
  "complaints.status.reviewing": "قيد المراجعة",
  "complaints.status.resolved": "تم الحل",
  "complaints.status.dismissed": "مرفوضة",
  "complaints.notes": "ملاحظات الإدارة",
  "complaints.notes.save": "حفظ الملاحظات",
  "complaints.delete": "حذف",
  "complaints.delete.confirm": "حذف هذه الشكوى؟ سيسمح هذا أيضاً لنفس الاتصال بإرسال شكوى جديدة.",
  "complaints.readOnly": "يمكنك قراءة الشكاوى. التعديل للمشرفين فقط.",
  "common.language": "اللغة",
  "settings.palette.title": "ألوان الموقع",
  "settings.palette.desc": "اختر ألوان الموقع بالكامل. لكل لون نسخة فاتحة وداكنة.",
  "settings.contrast.title": "تباين عالٍ",
  "settings.contrast.desc": "نصوص وحدود أوضح لقراءة أسهل.",
  "settings.amoled.title": "أسود خالص في الوضع الداكن",
  "settings.amoled.desc": "يوفّر البطارية في الهواتف ذات شاشات OLED.",
  "settings.theme.contrast": "تباين عالٍ",
};

const dictionaries: Record<Language, Record<TranslationKey, string>> = { en, ar };

type I18nContextType = {
  language: Language;
  dir: "ltr" | "rtl";
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nContextType | undefined>(undefined);

function readStoredLanguage(): Language {
  try {
    return localStorage.getItem("language") === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
}

const ARABIC_FONT_ID = "font-arabic";

function ensureArabicFont() {
  if (document.getElementById(ARABIC_FONT_ID)) return;
  const link = document.createElement("link");
  link.id = ARABIC_FONT_ID;
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400..700&display=swap";
  document.head.appendChild(link);
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readStoredLanguage);

  // The account's saved language wins once the user is known
  const { data: user } = useQuery<{ language?: Language } | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
  });
  useEffect(() => {
    if (user?.language === "en" || user?.language === "ar") {
      setLanguageState(user.language);
    }
  }, [user?.language]);

  const dir = language === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    try {
      localStorage.setItem("language", language);
    } catch {
      // ignore
    }
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
    if (language === "ar") ensureArabicFont();
  }, [language, dir]);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      let text = dictionaries[language][key] ?? en[key] ?? key;
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.replace(`{${name}}`, String(value));
        }
      }
      return text;
    },
    [language],
  );

  const value = useMemo(() => ({ language, dir, setLanguage: setLanguageState, t }), [language, dir, t]) as I18nContextType;

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used within a LanguageProvider");
  }
  return context;
}
