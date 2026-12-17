import { Badge } from "@/components/ui/badge";

// Calm, readable badge for the principal and teacher admins (nothing for ordinary teachers)
export function StaffRoleBadge({ role, className = "" }: { role?: string | null; className?: string }) {
  if (role === "principal") {
    return (
      <Badge
        variant="outline"
        className={`border-amber-500/60 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200 ${className}`}
        data-testid="badge-principal"
      >
        Principal · المدير
      </Badge>
    );
  }
  if (role === "teacher_admin") {
    return (
      <Badge variant="outline" className={`border-sky-500/50 text-sky-800 dark:text-sky-200 ${className}`} data-testid="badge-teacher-admin">
        Administrator · إداري
      </Badge>
    );
  }
  return null;
}

export const STAFF_ROLE_LABELS: Record<string, string> = {
  teacher: "Teacher · مدرّس",
  teacher_admin: "Teacher admin · إداري",
  principal: "Principal · المدير",
};
