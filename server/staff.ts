import type { Request } from "express";
import type { Teacher, User, StaffRole } from "@shared/schema";
import { STAFF_ROLES } from "@shared/schema";
import { storage } from "./storage";

/**
 * Who can do what among school staff.
 *  - IT admins (role "admin"): run the site. The owner is the first admin and stays above everyone.
 *  - Teacher admins (teacher accounts with staffRole "teacher_admin") and the principal
 *    (staffRole "principal"): manage weekly/exam schedules and choose each teacher's scope.
 *    The principal has the same powers as a teacher admin, plus a principal badge.
 *  - Only the owner gives or takes away the teacher admin / principal roles.
 */
export type StaffAccess = {
  user: User | undefined;
  teacher: Teacher | undefined;
  isItAdmin: boolean;
  isOwner: boolean;
  staffRole: StaffRole | null;
  isPrincipal: boolean;
  isTeacherAdmin: boolean; // true for teacher admins and the principal
  canEditSchedules: boolean;
  canManageTeacherScopes: boolean;
};

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export async function getStaffAccess(userId: string | undefined): Promise<StaffAccess> {
  const user = userId ? await storage.getUser(userId) : undefined;
  const isItAdmin = user?.role === "admin";
  const isOwner = isItAdmin && (await storage.getOwnerId()) === user!.id;
  let teacher: Teacher | undefined;
  if (user?.role === "teacher" && user.teacherProfileId) {
    teacher = await storage.getTeacher(user.teacherProfileId);
    // The profile must still belong to this account
    if (teacher && teacher.claimedByUserId && teacher.claimedByUserId !== user.id) teacher = undefined;
  }
  const staffRole = teacher && isStaffRole(teacher.staffRole) ? teacher.staffRole : user?.role === "teacher" ? "teacher" : null;
  const isPrincipal = staffRole === "principal";
  const isTeacherAdmin = staffRole === "teacher_admin" || isPrincipal;
  return {
    user,
    teacher,
    isItAdmin,
    isOwner,
    staffRole,
    isPrincipal,
    isTeacherAdmin,
    canEditSchedules: isOwner || isTeacherAdmin,
    canManageTeacherScopes: isItAdmin || isTeacherAdmin,
  };
}

export function staffAccessFor(req: Request): Promise<StaffAccess> {
  return getStaffAccess(req.session.userId);
}
