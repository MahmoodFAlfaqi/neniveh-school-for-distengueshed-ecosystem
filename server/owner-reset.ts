import { storage } from "./storage";

/**
 * Emergency owner password reset.
 *
 * If OWNER_RESET_PASSWORD is set on the server (Render env var), the owner's
 * password is replaced with it when the server starts, and any sign-in lock on
 * the owner's username is cleared. The password itself never lives in the repo.
 *
 * Use once: set the variable, wait for the deploy, sign in, change the password
 * in Settings, then DELETE the variable so later restarts don't reset it again.
 */
export async function resetOwnerPasswordFromEnv() {
  const newPassword = process.env.OWNER_RESET_PASSWORD;
  if (!newPassword) return;

  try {
    if (newPassword.length < 8) {
      console.error("[OWNER_RESET] OWNER_RESET_PASSWORD must be at least 8 characters. Skipped.");
      return;
    }

    const targetName = process.env.OWNER_RESET_USERNAME?.trim();
    let owner = targetName ? await storage.getUserByUsername(targetName) : undefined;
    if (!owner) {
      const ownerId = await storage.getOwnerId();
      owner = ownerId ? await storage.getUser(ownerId) : undefined;
    }
    if (!owner) {
      console.error("[OWNER_RESET] No owner found. Set OWNER_RESET_USERNAME to the admin's username.");
      return;
    }
    if (owner.role !== "admin") {
      console.error(`[OWNER_RESET] ${owner.username} is not an admin. Skipped.`);
      return;
    }

    await storage.updatePassword(owner.id, newPassword);
    await storage.clearFailedLoginAttempts(owner.username);
    console.warn(
      `[OWNER_RESET] Password reset for ${owner.username}. Remove OWNER_RESET_PASSWORD from the environment now.`,
    );
  } catch (error) {
    console.error("[OWNER_RESET] Failed:", error);
  }
}
