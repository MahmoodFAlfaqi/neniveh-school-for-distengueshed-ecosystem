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

  // Student IDs that make the student a Parliament member when they sign up
  `ALTER TABLE IF EXISTS admin_student_ids ADD COLUMN IF NOT EXISTS is_parliament_member boolean NOT NULL DEFAULT false`,

  // Forms & polls
  `DO $$ BEGIN
     CREATE TYPE form_audience AS ENUM ('members', 'public');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     CREATE TYPE form_kind AS ENUM ('form', 'poll');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     CREATE TYPE form_question_type AS ENUM ('short_text', 'paragraph', 'single_choice', 'multi_choice', 'scale', 'grid', 'page');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS forms (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     title text NOT NULL,
     description text,
     kind form_kind NOT NULL DEFAULT 'form',
     audience form_audience NOT NULL DEFAULT 'members',
     is_mandatory boolean NOT NULL DEFAULT false,
     creator_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     is_anonymous boolean NOT NULL DEFAULT false,
     show_results boolean NOT NULL DEFAULT true,
     is_open boolean NOT NULL DEFAULT true,
     allow_edits boolean NOT NULL DEFAULT false,
     confirmation_message text,
     closes_at timestamp,
     created_at timestamp NOT NULL DEFAULT now(),
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS form_questions (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     form_id varchar NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     position integer NOT NULL,
     type form_question_type NOT NULL,
     prompt text NOT NULL,
     help_text text,
     required boolean NOT NULL DEFAULT false,
     options text[],
     columns text[],
     allow_other boolean NOT NULL DEFAULT false,
     scale_min integer,
     scale_max integer,
     scale_low_label text,
     scale_high_label text
   )`,
  `CREATE TABLE IF NOT EXISTS form_responses (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     form_id varchar NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     user_id varchar REFERENCES users(id) ON DELETE CASCADE,
     ip_hash text,
     submitted_at timestamp NOT NULL DEFAULT now(),
     CONSTRAINT form_responses_form_id_user_id_unique UNIQUE (form_id, user_id),
     CONSTRAINT form_responses_form_id_ip_hash_unique UNIQUE (form_id, ip_hash)
   )`,
  `CREATE TABLE IF NOT EXISTS form_answers (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     response_id varchar NOT NULL REFERENCES form_responses(id) ON DELETE CASCADE,
     question_id varchar NOT NULL REFERENCES form_questions(id) ON DELETE CASCADE,
     value json NOT NULL,
     CONSTRAINT form_answers_response_id_question_id_unique UNIQUE (response_id, question_id)
   )`,
  // Columns added after the tables were first created
  `ALTER TABLE forms ADD COLUMN IF NOT EXISTS allow_edits boolean NOT NULL DEFAULT false`,
  `ALTER TABLE forms ADD COLUMN IF NOT EXISTS confirmation_message text`,
  // Resetting the complaint limit clears ip_hash, so it may be empty
  `ALTER TABLE IF EXISTS complaints ALTER COLUMN ip_hash DROP NOT NULL`,

  // Teacher profiles and teacher accounts (older databases may miss some of these columns)
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS teacher_id text`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS claimed_by_user_id varchar`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS is_claimed boolean NOT NULL DEFAULT false`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS photo_url text`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS description text`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS academic_achievements text[]`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS subjects text[]`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS sections text[]`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS classroom_rules text[]`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS admin_notes text`,
  `ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS teacher_profile_id varchar`,

  // School staff roles (principal, teacher admins) and hiding staff from the Teachers list
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS staff_role text NOT NULL DEFAULT 'teacher'`,
  `ALTER TABLE IF EXISTS teachers ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false`,
];

export async function ensureSchema() {
  for (const statement of statements) {
    await pool.query(statement);
  }
}
