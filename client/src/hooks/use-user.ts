import { useQuery } from "@tanstack/react-query";
import type { User, StaffRole } from "@shared/schema";

export type { User };

// What /api/auth/me returns on top of the user record
export type CurrentUser = User & {
  isOwner?: boolean;
  staffRole?: StaffRole | null;
  isPrincipal?: boolean;
  isTeacherAdmin?: boolean; // teacher admins and the principal
  canEditSchedules?: boolean;
  canManageTeacherScopes?: boolean;
};

export function useUser() {
  const { data: user, isLoading, error } = useQuery<CurrentUser>({
    queryKey: ["/api/auth/me"],
  });

  return { user, isLoading, error };
}
