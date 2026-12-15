import crypto from "crypto";
import { storage } from "./storage";

// Random access code, e.g. "k7Qm2xPz9a". Codes are never written in the repository.
function randomAccessCode(length = 10): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let code = "";
  for (let i = 0; i < length; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  return code;
}

/**
 * Seed scopes and access codes on server startup
 * Safe to run multiple times - checks for existing data first
 */
export async function seedScopes() {
  try {
    console.log("[SEED] Checking scopes initialization...");
    
    // Check if scopes already exist
    const existingScopes = await storage.getAllScopes();
    if (existingScopes && existingScopes.length > 0) {
      console.log(`[SEED] ✓ Found ${existingScopes.length} existing scopes, skipping seed`);
      return;
    }
    
    console.log("[SEED] 🌱 No scopes found, initializing default scopes...");
    
    // Public Square Scope (always accessible, no access code needed)
    await storage.createScope({
      name: "Public Square",
      type: "public",
      accessCode: null,
    });
    console.log(`[SEED] ✓ Created public square scope`);
    
    // Grade Scopes (6 grades)
    const gradeScopes = [
      { grade: 1 },
      { grade: 2 },
      { grade: 3 },
      { grade: 4 },
      { grade: 5 },
      { grade: 6 },
    ];
    
    for (const { grade } of gradeScopes) {
      await storage.createScope({
        name: `Grade ${grade}`,
        type: "grade",
        gradeNumber: grade,
        accessCode: randomAccessCode(),
      });
    }
    console.log(`[SEED] ✓ Created ${gradeScopes.length} grade scopes`);
    
    // Class Scopes (5 classes per grade: A, B, C, D, E)
    const classScopes = [
      // Grade 1
      { grade: 1, section: "A" },
      { grade: 1, section: "B" },
      { grade: 1, section: "C" },
      { grade: 1, section: "D" },
      { grade: 1, section: "E" },
      // Grade 2
      { grade: 2, section: "A" },
      { grade: 2, section: "B" },
      { grade: 2, section: "C" },
      { grade: 2, section: "D" },
      { grade: 2, section: "E" },
      // Grade 3
      { grade: 3, section: "A" },
      { grade: 3, section: "B" },
      { grade: 3, section: "C" },
      { grade: 3, section: "D" },
      { grade: 3, section: "E" },
      // Grade 4
      { grade: 4, section: "A" },
      { grade: 4, section: "B" },
      { grade: 4, section: "C" },
      { grade: 4, section: "D" },
      { grade: 4, section: "E" },
      // Grade 5
      { grade: 5, section: "A" },
      { grade: 5, section: "B" },
      { grade: 5, section: "C" },
      { grade: 5, section: "D" },
      { grade: 5, section: "E" },
      // Grade 6
      { grade: 6, section: "A" },
      { grade: 6, section: "B" },
      { grade: 6, section: "C" },
      { grade: 6, section: "D" },
      { grade: 6, section: "E" },
    ];
    
    for (const { grade, section } of classScopes) {
      const sectionName = `${grade}-${section}`;
      await storage.createScope({
        name: `Class ${sectionName}`,
        type: "section",
        sectionName,
        accessCode: randomAccessCode(),
      });
    }
    
    console.log(`[SEED] ✓ Created ${classScopes.length} class section scopes`);
    console.log(`[SEED] ✅ Scope initialization complete! (1 public + ${gradeScopes.length} grades + ${classScopes.length} class sections)`);
    
  } catch (error) {
    console.error("[SEED] ❌ Failed to seed scopes:", error);
    // Don't throw - allow server to continue running
  }
}
