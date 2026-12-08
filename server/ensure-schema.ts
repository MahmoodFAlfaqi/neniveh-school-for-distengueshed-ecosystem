import { pool } from "./db";

/**
 * Small, idempotent schema upgrades run on every start, so a deploy works even if
 * nobody ran `npm run db:push`. Each statement is safe to run again.
 * Keep this in step with shared/schema.ts.
 */
const statements = [
  // Student Parliament tag
  `ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS is_parliament_member boolean NOT NULL DEFAULT false`,

  // Anonymous complaints
  `DO $$ BEGIN
     CREATE TYPE complaint_status AS ENUM ('new', 'reviewing', 'resolved', 'dismissed');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     CREATE TYPE complaint_category AS ENUM ('academic', 'teachers', 'facilities', 'safety', 'administration', 'other');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS complaints (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     category complaint_category NOT NULL DEFAULT 'other',
     subject text,
     message text NOT NULL,
     grade integer,
     ip_hash text NOT NULL UNIQUE,
     status complaint_status NOT NULL DEFAULT 'new',
     admin_notes text,
     created_at timestamp NOT NULL DEFAULT now(),
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
];

export async function ensureSchema() {
  for (const statement of statements) {
    await pool.query(statement);
  }
}
