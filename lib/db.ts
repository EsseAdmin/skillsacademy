import { Client, Pool, type QueryResult } from "pg";
import { createHash } from "node:crypto";
import { getConnectionString as getNetlifyConnectionString } from "@netlify/database";
import { cloudflareEnv } from "./cloudflare";

// The database is Postgres. Where the connection string comes from depends on the host:
// - Cloudflare Workers: the HYPERDRIVE binding (Cloudflare's connection pooler in front of Postgres).
// - Anywhere, if set: DATABASE_URL (local development, or any other Postgres host).
// - Netlify: Netlify Database (a managed Postgres, powered by Neon).
function resolveConnectionString(): string {
  const hyperdrive = cloudflareEnv()?.HYPERDRIVE;
  if (hyperdrive) return hyperdrive.connectionString;
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    // Throws outside a Netlify context (e.g. local dev without `netlify dev`
    // and without DATABASE_URL set) — caught below for a clearer error.
    return getNetlifyConnectionString();
  } catch {
    throw new Error(
      "No database connection string found. Set DATABASE_URL for local development " +
        "(e.g. postgres://user:pass@localhost:5432/skillsacademy_dev), or deploy with a " +
        "Hyperdrive binding (Cloudflare) or Netlify Database (Netlify)."
    );
  }
}

declare global {
  var __skillsacademy_pool__: Pool | undefined;
}

function createPool(): Pool {
  return new Pool({ connectionString: resolveConnectionString(), max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000 });
}

// Node hosts (Netlify, `next dev`) keep one long-lived pool per instance.
function nodePool(): Pool {
  if (!globalThis.__skillsacademy_pool__) globalThis.__skillsacademy_pool__ = createPool();
  return globalThis.__skillsacademy_pool__;
}

type PooledClient = { query: Client["query"]; release: () => void };

// Cloudflare Workers don't allow one request to use a socket opened by another request, so a
// shared pool breaks there. Instead each query (or transaction) opens its own connection to
// Hyperdrive, which is cheap: Hyperdrive keeps the real connections to Postgres warm.
async function workerClient(): Promise<PooledClient> {
  const client = new Client({ connectionString: resolveConnectionString(), connectionTimeoutMillis: 15_000 });
  await client.connect();
  return {
    query: client.query.bind(client) as Client["query"],
    release: () => {
      client.end().catch(() => {});
    },
  };
}

// The small part of the pg Pool API this file uses, routed to whichever of the two set-ups fits the host.
export const pool = {
  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    if (!cloudflareEnv()) return nodePool().query(sql, params);
    const client = await workerClient();
    try {
      return await client.query(sql, params);
    } finally {
      client.release();
    }
  },
  async connect(): Promise<PooledClient> {
    if (!cloudflareEnv()) return nodePool().connect();
    return workerClient();
  },
  /** Closes the long-lived pool (test scripts call this before exiting). Nothing to close on Cloudflare. */
  async end(): Promise<void> {
    const p = globalThis.__skillsacademy_pool__;
    globalThis.__skillsacademy_pool__ = undefined;
    if (p) await p.end();
  },
};

/** Run a query and return all rows as plain objects. */
export async function queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await ensureSchema();
  const result = await pool.query(sql, params);
  return result.rows as T[];
}

/** Run a query and return the first row, or undefined if there were none. */
export async function queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  await ensureSchema();
  const result = await pool.query(sql, params);
  return (result.rows[0] as T) ?? undefined;
}

/** Run a statement (INSERT/UPDATE/DELETE) without needing the result rows. */
export async function exec(sql: string, params: unknown[] = []): Promise<void> {
  await ensureSchema();
  await pool.query(sql, params);
}

/**
 * Runs a series of statements as a single atomic transaction on one
 * pooled client — either every statement in `fn` takes effect, or (on any
 * error) none of them do. Needed for multi-table operations like
 * permanently erasing an academy, where a handful of DELETEs across
 * dependent tables must all succeed together rather than leaving the
 * database half-cleaned-up if one of them fails partway through.
 */
export async function withTransaction<T>(
  fn: (run: (sql: string, params?: unknown[]) => Promise<void>) => Promise<T>
): Promise<T> {
  await ensureSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn((sql, params = []) => client.query(sql, params).then(() => undefined));
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Gives every academy that has no account yet one: academies whose first admin has the same email share one account
 * (so one person who already runs several academies sees them all together). The account's sign-in is that first
 * admin's, with the oldest academy's password. Idempotent: it only touches academies with no account. Also run by the
 * demo seed, which creates academies after the schema has been applied.
 */
export const ACCOUNT_BACKFILL_SQL = `
INSERT INTO accounts (id, account_number, name, sector, owner_name, owner_email, password_hash, created_at, updated_at)
SELECT gen_random_uuid()::text, 'SA-' || nextval('account_number_seq'), f.name, f.sector, f.owner_name, f.owner_email, f.password_hash, f.acad_created, f.acad_created
FROM (
  SELECT DISTINCT ON (o.owner_email) o.owner_email, o.owner_name, o.password_hash, o.sector, o.acad_created,
         COALESCE(NULLIF(btrim(o.company_name), ''), o.acad_name) AS name
  FROM (
    SELECT a.id AS academy_id, a.created_at AS acad_created, a.sector, a.name AS acad_name, a.company_name,
           COALESCE(u.name, 'Account owner') AS owner_name,
           lower(btrim(COALESCE(u.email, a.contact_email))) AS owner_email,
           COALESCE(u.password_hash, '!') AS password_hash
    FROM academies a
    LEFT JOIN LATERAL (SELECT name, email, password_hash FROM users WHERE academy_id = a.id AND role = 'ACADEMY_ADMIN' ORDER BY created_at LIMIT 1) u ON TRUE
    WHERE a.account_id IS NULL
  ) o
  ORDER BY o.owner_email, o.acad_created
) f
ORDER BY f.acad_created
ON CONFLICT (owner_email) DO NOTHING;

UPDATE academies SET account_id = acc.id
FROM accounts acc
WHERE academies.account_id IS NULL
  AND acc.owner_email = lower(btrim(COALESCE(
        (SELECT u.email FROM users u WHERE u.academy_id = academies.id AND u.role = 'ACADEMY_ADMIN' ORDER BY u.created_at LIMIT 1),
        academies.contact_email)));

-- An account that already has an academy has had its free trial: later academies are billed from the start.
UPDATE accounts SET trial_used_at = created_at WHERE trial_used_at IS NULL AND EXISTS (SELECT 1 FROM academies WHERE account_id = accounts.id);
`;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS super_admins (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  primary_color TEXT NOT NULL,
  secondary_color TEXT NOT NULL,
  accent_color TEXT NOT NULL,
  font_heading TEXT NOT NULL,
  preview_style TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  price_pence INTEGER NOT NULL,
  trial_days INTEGER NOT NULL DEFAULT 14,
  max_learners INTEGER,
  max_instructors INTEGER,
  max_courses INTEGER,
  features_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS academies (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sector TEXT NOT NULL DEFAULT 'business',
  template_id TEXT NOT NULL REFERENCES templates(id),
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  subscription_status TEXT NOT NULL DEFAULT 'trialing',
  trial_ends_at TEXT NOT NULL,
  logo_text TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 0,
  hero_headline TEXT NOT NULL DEFAULT '',
  hero_tagline TEXT NOT NULL DEFAULT '',
  about_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  academy_id TEXT REFERENCES academies(id),
  role TEXT NOT NULL, -- ACADEMY_ADMIN | INSTRUCTOR | LEARNER
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(academy_id, email)
);

CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General',
  price_pence INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  cover_emoji TEXT NOT NULL DEFAULT '📘',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS modules (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL, -- TEXT | URL | FILE
  content_text TEXT,
  content_url TEXT,
  file_path TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS course_modules (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL DEFAULT 0,
  UNIQUE(course_id, module_id)
);

-- Module sections: a "Module with sections" (content_type SECTIONS) holds ordered sections (by default Training Session,
-- Activities, Further Learning & Resources); the activities/resources in a section are ordinary modules whose
-- parent_module_id/section_id point back here (they are not in course_modules, so the course itself still lists only the container).
CREATE TABLE IF NOT EXISTS module_sections (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_module_sections_module ON module_sections(module_id, order_index);
ALTER TABLE modules ADD COLUMN IF NOT EXISTS parent_module_id TEXT REFERENCES modules(id) ON DELETE CASCADE;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS section_id TEXT REFERENCES module_sections(id) ON DELETE CASCADE;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS item_order INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_modules_parent ON modules(parent_module_id, section_id, item_order) WHERE parent_module_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS course_instructors (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  instructor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL,
  UNIQUE(course_id, instructor_id)
);

CREATE TABLE IF NOT EXISTS module_instructors (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  instructor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL,
  UNIQUE(module_id, instructor_id)
);

CREATE TABLE IF NOT EXISTS enrollments (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id),
  course_id TEXT NOT NULL REFERENCES courses(id),
  learner_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active', -- active | completed
  payment_status TEXT NOT NULL DEFAULT 'unpaid', -- unpaid | paid | free
  progress_pct INTEGER NOT NULL DEFAULT 0,
  enrolled_at TEXT NOT NULL,
  UNIQUE(course_id, learner_id)
);

CREATE TABLE IF NOT EXISTS module_completions (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  module_id TEXT NOT NULL REFERENCES modules(id),
  completed_at TEXT NOT NULL,
  UNIQUE(enrollment_id, module_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id),
  learner_id TEXT NOT NULL REFERENCES users(id),
  course_id TEXT REFERENCES courses(id),
  amount_pence INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'GBP',
  status TEXT NOT NULL DEFAULT 'succeeded',
  provider TEXT NOT NULL DEFAULT 'simulated',
  card_last4 TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_invoices (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id),
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  amount_pence INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'paid',
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The editable SkillsAcademy.ai home page (super admin: draft -> preview -> publish).
-- published_json NULL = still the original built-in design. Every publish also keeps a copy in
-- marketing_page_versions (newest 20) so an earlier version can be brought back as the draft.
CREATE TABLE IF NOT EXISTS marketing_pages (
  page_key TEXT PRIMARY KEY,
  draft_json TEXT,
  published_json TEXT,
  draft_updated_at TEXT,
  draft_updated_by TEXT,
  published_at TEXT,
  published_by TEXT
);
CREATE TABLE IF NOT EXISTS marketing_page_versions (
  id TEXT PRIMARY KEY,
  page_key TEXT NOT NULL,
  content_json TEXT NOT NULL,
  published_at TEXT NOT NULL,
  published_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_marketing_versions ON marketing_page_versions(page_key, published_at);

-- Each academy's designed public page (academy admin: draft -> preview -> publish).
-- No row, or published_json NULL = the academy still shows its original simple page.
-- Every publish also keeps a copy in academy_page_versions (newest 20 per academy).
CREATE TABLE IF NOT EXISTS academy_pages (
  academy_id TEXT PRIMARY KEY,
  draft_json TEXT,
  published_json TEXT,
  draft_updated_at TEXT,
  draft_updated_by TEXT,
  published_at TEXT,
  published_by TEXT
);
CREATE TABLE IF NOT EXISTS academy_page_versions (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL,
  content_json TEXT NOT NULL,
  published_at TEXT NOT NULL,
  published_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_academy_page_versions ON academy_page_versions(academy_id, published_at);

-- ---------- Live classes (Zoom / Microsoft Teams) ----------
-- One OAuth connection per academy per provider. Tokens are encrypted at
-- rest (see src/lib/crypto.ts) before being stored here.
CREATE TABLE IF NOT EXISTS academy_integrations (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, -- 'zoom' | 'microsoft'
  external_account_id TEXT,
  external_account_email TEXT,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  token_expires_at TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  connected_by TEXT NOT NULL REFERENCES users(id),
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(academy_id, provider)
);

-- content_type on modules grows new values: LIVE_SESSION | QUIZ | SCORM | VIDEO
-- (alongside the existing TEXT | URL | FILE) — no DB-level CHECK constraint,
-- enforced in the application layer same as the original three.
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_provider TEXT; -- 'zoom' | 'microsoft'
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_meeting_id TEXT;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_join_url TEXT;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_start_url TEXT;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_start_time TEXT;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_duration_minutes INTEGER;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS live_password TEXT;

-- ---------- Quizzes / assessments ----------
CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  module_id TEXT REFERENCES modules(id) ON DELETE CASCADE,
  course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  pass_threshold_pct INTEGER NOT NULL DEFAULT 70,
  time_limit_minutes INTEGER,
  max_attempts INTEGER,
  shuffle_questions INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quiz_questions (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  question_type TEXT NOT NULL, -- single_choice | multiple_choice | true_false | short_answer
  prompt TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 1,
  order_index INTEGER NOT NULL DEFAULT 0,
  short_answer_accepted TEXT -- JSON array of accepted normalized answers (short_answer only)
);

CREATE TABLE IF NOT EXISTS quiz_options (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE,
  option_text TEXT NOT NULL,
  is_correct INTEGER NOT NULL DEFAULT 0,
  order_index INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES users(id),
  enrollment_id TEXT REFERENCES enrollments(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  submitted_at TEXT,
  score_pct INTEGER,
  passed INTEGER NOT NULL DEFAULT 0,
  answers_json TEXT NOT NULL DEFAULT '{}'
);

-- ---------- SCORM packages ----------
CREATE TABLE IF NOT EXISTS scorm_packages (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  version TEXT NOT NULL, -- '1.2' | '2004'
  title TEXT NOT NULL,
  launch_path TEXT NOT NULL, -- relative path to the launch file inside the extracted package
  storage_prefix TEXT NOT NULL, -- blob/local-disk key prefix the extracted package lives under
  manifest_identifier TEXT,
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scorm_attempts (
  id TEXT PRIMARY KEY,
  scorm_package_id TEXT NOT NULL REFERENCES scorm_packages(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES users(id),
  enrollment_id TEXT REFERENCES enrollments(id) ON DELETE CASCADE,
  lesson_status TEXT, -- SCORM 1.2 cmi.core.lesson_status
  completion_status TEXT, -- SCORM 2004 cmi.completion_status
  success_status TEXT, -- SCORM 2004 cmi.success_status
  score_raw INTEGER,
  suspend_data TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(scorm_package_id, learner_id)
);

-- ---------- Certification ----------
ALTER TABLE courses ADD COLUMN IF NOT EXISTS certification_enabled INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS certificates (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES users(id),
  enrollment_id TEXT REFERENCES enrollments(id) ON DELETE CASCADE,
  certificate_number TEXT NOT NULL UNIQUE,
  pdf_path TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  UNIQUE(course_id, learner_id)
);

-- (The old per-course SEO / marketing columns, seo_*, were removed from the product. Existing databases keep them, unused.)

-- ---------- Custom academy templates ----------
-- academy_id NULL = one of the built-in preset templates (available to every
-- academy); academy_id set = a custom template an academy admin created for
-- their own branding, visible only to that academy alongside the presets.
ALTER TABLE templates ADD COLUMN IF NOT EXISTS academy_id TEXT REFERENCES academies(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_templates_academy_id ON templates(academy_id);

-- ---------- Academy homepage content blocks ----------
-- Lets an academy admin build out their live public homepage beyond the
-- fixed hero/about/catalog sections — arbitrary text sections, images,
-- embedded videos, and dated news/announcement posts, shown in order
-- between the About section and the course catalog.
CREATE TABLE IF NOT EXISTS site_blocks (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  block_type TEXT NOT NULL, -- 'TEXT' | 'IMAGE' | 'VIDEO' | 'NEWS' | 'LEARN'
  title TEXT NOT NULL,
  body_text TEXT,
  image_path TEXT,
  video_url TEXT,
  is_published INTEGER NOT NULL DEFAULT 1,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_blocks_academy_id ON site_blocks(academy_id);

-- ---------- Custom domains ----------
-- Lets an academy admin point their own domain (e.g. academy.theircompany.com)
-- at their academy. custom_domain_verification_token is a random value the
-- admin proves control of the domain with (as a DNS TXT record) before we
-- start routing traffic for it; custom_domain_verified_at is set once that
-- check passes. A partial unique index (rather than a plain UNIQUE column
-- constraint) is used so multiple academies can each have NULL (no domain
-- set) without colliding.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS custom_domain TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS custom_domain_verification_token TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS custom_domain_verified_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_academies_custom_domain ON academies(custom_domain) WHERE custom_domain IS NOT NULL;

-- ---------- Password reset tokens ----------
-- Lets a tenant user (academy admin, instructor, or learner) recover their
-- account via a "forgot my password" email flow instead of a fixed demo
-- password. Only the SHA-256 hash of the token is stored, never the raw
-- token itself — the raw token only ever exists in the emailed link and in
-- memory for the moment it's verified, same principle as a session secret,
-- so a database read alone can't be used to reset someone's password.
-- Tokens are single-use (used_at) and short-lived (expires_at).
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens(user_id);

-- Small rolling log of what email sending and Stripe actually answered
-- (success or the provider's real error message), shown on the Super Admin
-- "System check" page. Exists because the hosting platform's function logs
-- aren't always reachable, and the tenant-facing messages are deliberately
-- generic. Never holds secrets; pruned to the most recent rows.
CREATE TABLE IF NOT EXISTS integration_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_events_created ON integration_events(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_password_reset_tokens_token_hash ON password_reset_tokens(token_hash);

-- ---------- Real subscription billing (Stripe) ----------
-- Replaces the old simulated "type any card number" checkout for academy
-- subscriptions. Academies pay the platform (not the other way around —
-- this isn't a Connect/marketplace setup), so a real Stripe Customer +
-- Subscription is created per academy, and a real Stripe Price per plan.
-- The platform owner's own bank payouts are a Stripe account-level setting
-- (Dashboard → Settings → Payouts) configured outside this app entirely —
-- nothing here stores bank account details.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_requested_at TEXT;
-- Weekly engagement email to the academy admins (lib/analyticsDigest.ts). On by default; sent_at stops double sends.
-- Optional link to where learners pay for a course (the academy's own website or payment system). The platform takes no payments.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS payment_url TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS analytics_digest INTEGER NOT NULL DEFAULT 1;
-- Which version of the Terms & Conditions the creator accepted at sign-up, when, and as whom (lib/terms.ts).
ALTER TABLE academies ADD COLUMN IF NOT EXISTS terms_version TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS terms_accepted_at TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS terms_accepted_by TEXT;
-- Telephone and postal address of the organisation, given at step 4 of creating an academy (lib/contactDetails.ts).
ALTER TABLE academies ADD COLUMN IF NOT EXISTS company_name TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS contact_phone TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS address_line1 TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS address_line2 TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS address_town TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS address_postcode TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS address_country TEXT;
-- One-time 6-digit codes that prove a person controls an email address BEFORE their academy is created (lib/signupEmail.ts).
-- Only keyed hashes are stored: neither the email nor the code is readable from a copy of this table.
CREATE TABLE IF NOT EXISTS signup_email_codes (
  id TEXT PRIMARY KEY,
  email_key TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_signup_email_codes_email ON signup_email_codes (email_key);
ALTER TABLE academies ADD COLUMN IF NOT EXISTS analytics_digest_sent_at TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_access_until TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_billing TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_notified_at TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_archive_at TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS cancellation_archived_at TEXT;
-- Complimentary (free) academies, granted only by the Super Admin: no end date = unlimited.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS is_complimentary INTEGER NOT NULL DEFAULT 0;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS complimentary_until TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS complimentary_note TEXT;
-- Course order inside an academy (lowest first). Existing academies keep the order they have always had (newest first): the one-off
-- backfill numbers the courses of every academy whose courses are all still 0.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
UPDATE courses c SET sort_order = r.rn
  FROM (SELECT id, row_number() OVER (PARTITION BY academy_id ORDER BY created_at DESC, id) AS rn FROM courses) r
 WHERE c.id = r.id AND NOT EXISTS (SELECT 1 FROM courses x WHERE x.academy_id = c.academy_id AND x.sort_order <> 0);
-- Super Admin override of the monthly AI allowance for one academy (NULL = use the plan's allowance). Existing academies stay NULL.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS ai_limit_override INTEGER;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS complimentary_granted_at TEXT;
-- Homepage: uploaded business logo (a stored file key) and the admin's 'What you'll learn' points, one per line.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS logo_image_path TEXT;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS learn_items TEXT NOT NULL DEFAULT '';
-- The public page is now just headline, tagline and courses. An academy that had written an About text or "What you'll learn"
-- points keeps them as HIDDEN homepage sections (the admin can show them again); done once per academy, new academies start as done.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS home_sections_migrated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE academies ALTER COLUMN home_sections_migrated SET DEFAULT TRUE;
INSERT INTO site_blocks (id, academy_id, block_type, title, body_text, is_published, order_index, created_at, updated_at)
  SELECT 'about-' || id, id, 'TEXT', 'About ' || name, about_text, 0, 1000,
         to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    FROM academies WHERE NOT home_sections_migrated AND btrim(about_text) <> ''
  ON CONFLICT (id) DO NOTHING;
INSERT INTO site_blocks (id, academy_id, block_type, title, body_text, is_published, order_index, created_at, updated_at)
  SELECT 'learn-' || id, id, 'LEARN', 'What you''ll learn', learn_items, 0, 1001,
         to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    FROM academies WHERE NOT home_sections_migrated AND btrim(learn_items) <> ''
  ON CONFLICT (id) DO NOTHING;
UPDATE academies SET home_sections_migrated = TRUE WHERE NOT home_sections_migrated;
-- Course landing page: optional cover image (storage key) and a free-text estimate such as '3-4 weeks, 4-8 hours per week'.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS cover_image_path TEXT;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS estimated_time TEXT NOT NULL DEFAULT '';

ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS stripe_product_id TEXT;
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS stripe_price_id TEXT;

-- provider distinguishes real Stripe-sourced rows from the legacy
-- simulated ones recorded by earlier passes (which default to
-- 'simulated', same convention as payments.provider above).
ALTER TABLE subscription_invoices ADD COLUMN IF NOT EXISTS stripe_invoice_id TEXT;
ALTER TABLE subscription_invoices ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'simulated';

-- Stripe delivers webhooks at-least-once and retries on any non-2xx
-- response, so the handler needs to be idempotent. Recording the event id
-- here (unique) before acting on it means a retried delivery of an
-- already-processed event is a no-op instead of e.g. double-recording an
-- invoice.
CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  id TEXT PRIMARY KEY,
  stripe_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- ---------- Email ownership verification ----------
-- Proves the person who created a tenant account (academy admin at signup,
-- an instructor/learner added by an admin, or a self-registering learner)
-- actually controls the email address on it, via a clicked confirmation
-- link — separate from password_reset_tokens above, which only ever proves
-- that *right now* (password recovery), not at account-creation time, and
-- is scoped to password changes specifically. email_verified_at is NULL
-- until the link is clicked; login is blocked until then (see
-- lib/actions/auth.ts#tenantLogin). Seeded demo users are marked verified
-- directly at seed time (lib/seed.ts) since they never receive a real
-- email. Same single-use/short-lived token shape as password_reset_tokens,
-- kept as its own table so a leaked/expired token from one flow can never
-- be replayed against the other.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TEXT;
-- 1 for a learner who created their own account: they must verify their email before using any course or module (lib/learnerAccess.ts).
ALTER TABLE users ADD COLUMN IF NOT EXISTS self_registered INTEGER NOT NULL DEFAULT 0;
-- Set when a learner uses the unsubscribe link in an academy email: they are skipped for academy-wide messages and promotions (lib/learnerMail.ts).
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_unsubscribed_at TEXT;

-- Emails sent to learners by an academy admin or instructor (lib/learnerMail.ts): one row per send, kept as the sent history.
CREATE TABLE IF NOT EXISTS learner_messages (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'message',          -- 'message' or 'promotion'
  scope TEXT NOT NULL,                          -- 'academy' | 'course' | 'not-enrolled'
  course_id TEXT,
  course_title TEXT,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learner_messages_academy ON learner_messages(academy_id, created_at);

-- Grandfather in every account that existed before this feature shipped.
-- Without this, deploying this migration would instantly lock every
-- existing real user (and every seeded demo account) out of an app they
-- could log into yesterday, over a verification step that didn't exist
-- when their account was created. Only touches rows still NULL, using
-- each account's own created_at as its (backdated) verification time, so
-- this is a one-time backfill — it can never re-verify or un-verify an
-- account created after the cutoff below, no matter how many times the
-- schema is re-applied on later deploys, so it stays safe to leave in
-- place permanently rather than needing to be removed after one release.
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL AND created_at < '2026-09-28T10:20:53.000Z';

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user_id ON email_verification_tokens(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_verification_tokens_token_hash ON email_verification_tokens(token_hash);

-- ---------- AI usage metering + the content development agent ----------
-- Every Anthropic call made on behalf of an academy writes one ai_usage row
-- *before* the call is made (that is what makes the monthly cap hard to
-- overshoot), then fills in the token counts once the call returns. The
-- monthly cap comes from the academy's plan (ai_monthly_limit; NULL means
-- "use the built-in default for that plan", see lib/aiUsage.ts).
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS ai_monthly_limit INTEGER;

CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  user_id TEXT,
  source TEXT NOT NULL, -- agent | generate | signup
  label TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_academy_created ON ai_usage(academy_id, created_at);

-- The public signup preview has no academy yet, so it is limited per
-- (hashed) visitor address instead. Raw addresses are never stored.
CREATE TABLE IF NOT EXISTS ai_public_usage (
  id TEXT PRIMARY KEY,
  visitor_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_public_usage_visitor ON ai_public_usage(visitor_hash, created_at);
-- Which public feature the call belonged to: the signup preview ('signup') or the website assistant ('sales'); each has its own limits.
ALTER TABLE ai_public_usage ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'signup';

-- ---------- Digital Human tutor (lib/tutor.ts) ----------
-- Tutor minutes are their own allowance, counted apart from AI actions: the plan's figure, or the Super Admin's
-- override for one academy (NULL = use the plan's / the built-in default).
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS tutor_monthly_minutes INTEGER;
ALTER TABLE academies ADD COLUMN IF NOT EXISTS tutor_minutes_override INTEGER;

-- One row per academy that has opened the tutor settings. No row = tutor switched off.
CREATE TABLE IF NOT EXISTS tutor_settings (
  academy_id TEXT PRIMARY KEY REFERENCES academies(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  tutor_name TEXT NOT NULL DEFAULT 'Your tutor',
  presenter TEXT NOT NULL DEFAULT 'amara',
  picture_path TEXT,
  provider TEXT NOT NULL DEFAULT 'builtin',   -- builtin | did
  provider_key_enc TEXT,                      -- sealed with lib/secretBox.ts; never sent to a browser
  provider_voice TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tutor_sessions (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  started_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  ended_at TEXT,
  turns INTEGER NOT NULL DEFAULT 0,
  seconds_used INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT,
  summary_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tutor_sessions_academy ON tutor_sessions(academy_id, started_at);
CREATE INDEX IF NOT EXISTS idx_tutor_sessions_user ON tutor_sessions(user_id, started_at);

-- The conversation, kept so the tutor can carry on and so the summary is written from what was really said.
-- Transcripts older than 30 days are deleted (lib/tutorStore.ts); the instructor only ever sees the summary.
CREATE TABLE IF NOT EXISTS tutor_messages (
  id TEXT PRIMARY KEY,
  seq BIGSERIAL,                             -- the order messages were said in (timestamps can tie)
  session_id TEXT NOT NULL REFERENCES tutor_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                        -- user | assistant
  body TEXT NOT NULL,
  meta_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tutor_messages_session ON tutor_messages(session_id, seq);

-- The ledger behind the monthly allowance: one row per turn (seconds charged + model tokens).
CREATE TABLE IF NOT EXISTS tutor_usage (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  kind TEXT NOT NULL,                        -- turn | summary
  seconds INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tutor_usage_academy ON tutor_usage(academy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tutor_usage_user ON tutor_usage(user_id, created_at);

-- Photo avatars: the tutor is a real photograph that is animated in the learner's browser (no avatar service). The platform keeps a
-- library of photos (academy_id NULL; managed by the Super Admin, who confirms the right to use each one) that every academy can pick
-- from, and each academy can add its own. calib_json holds where the eyes, mouth and chin are (lib/avatarAnimation.ts).
CREATE TABLE IF NOT EXISTS tutor_photos (
  id TEXT PRIMARY KEY,
  academy_id TEXT REFERENCES academies(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT 'female',
  file_path TEXT NOT NULL,
  calib_json TEXT,
  rights_note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  uploaded_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tutor_photos_academy ON tutor_photos(academy_id, created_at);
ALTER TABLE tutor_settings ADD COLUMN IF NOT EXISTS photo_id TEXT;
ALTER TABLE tutor_settings ADD COLUMN IF NOT EXISTS voice_json TEXT;
-- A picture uploaded before the library existed becomes that academy's own photo (picture_path is then emptied, so this runs once).
INSERT INTO tutor_photos (id, academy_id, label, gender, file_path, rights_note, created_at)
  SELECT 'legacy-' || academy_id, academy_id, 'Our picture', 'female', picture_path, 'Uploaded before the photo library existed', updated_at
  FROM tutor_settings WHERE picture_path IS NOT NULL ON CONFLICT (id) DO NOTHING;
UPDATE tutor_settings SET photo_id = 'legacy-' || academy_id, picture_path = NULL WHERE picture_path IS NOT NULL AND photo_id IS NULL;

-- ---------- Avatar studio (lib/avatarStore.ts) ----------
-- NOTE: tutor_settings / tutor_sessions / tutor_messages / tutor_usage above belong to the retired browser-animated "Digital tutor"
-- (removed in pass 76). They are left in place so no data is lost and nothing here reads them. tutor_photos is the photo library the
-- avatar studio still uses, and subscription_plans.tutor_monthly_minutes / academies.tutor_minutes_override now hold the monthly
-- AVATAR VIDEO minutes (same columns, new meaning, so nothing needs migrating).

-- The one render engine (a GPU worker the platform owns, see worker/). It pulls jobs from us with this token; only the token's hash is kept.
CREATE TABLE IF NOT EXISTS avatar_engine (
  id TEXT PRIMARY KEY,
  token_hash TEXT,
  token_created_at TEXT,
  last_seen_at TEXT,
  worker_name TEXT,
  worker_version TEXT,
  engine_name TEXT,
  voices_json TEXT,
  max_seconds INTEGER
);

-- A presenter: a name, a photo (tutor_photos) and a voice (one of the engine's voices) that sessions are delivered by.
CREATE TABLE IF NOT EXISTS avatar_presenters (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  voice TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_avatar_presenters_academy ON avatar_presenters(academy_id, created_at);

-- A session: a script delivered by a presenter as a video, optionally assigned to a course (intro) or to one module.
-- video_job_id is the last render that worked (it keeps playing while a new render runs); render_job_id is the one in flight.
CREATE TABLE IF NOT EXISTS avatar_sessions (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  scenes_json TEXT NOT NULL,
  presenter_id TEXT,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  module_id TEXT REFERENCES modules(id) ON DELETE SET NULL,
  video_job_id TEXT,
  rendered_hash TEXT,
  render_job_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_avatar_sessions_academy ON avatar_sessions(academy_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_avatar_sessions_course ON avatar_sessions(course_id);
CREATE INDEX IF NOT EXISTS idx_avatar_sessions_module ON avatar_sessions(module_id);

-- One render. kind 'session' = a lesson video; kind 'answer' = the short clip answering a learner's question.
CREATE TABLE IF NOT EXISTS avatar_jobs (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  session_id TEXT,
  course_id TEXT,
  user_id TEXT,
  question TEXT,
  scenes_json TEXT NOT NULL,
  script_hash TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  voice TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'queued',     -- queued | claimed | done | failed | cancelled
  progress INTEGER NOT NULL DEFAULT 0,
  stage TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  heartbeat_at TEXT,
  finished_at TEXT,
  error TEXT,
  est_seconds INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER,
  video_bytes BIGINT,
  scene_times_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_avatar_jobs_queue ON avatar_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_avatar_jobs_academy ON avatar_jobs(academy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_avatar_jobs_user ON avatar_jobs(user_id, created_at);

-- The finished video is stored in pieces (a serverless request body can't carry a whole video): one row per piece, the bytes in file storage.
CREATE TABLE IF NOT EXISTS avatar_video_parts (
  job_id TEXT NOT NULL REFERENCES avatar_jobs(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (job_id, idx)
);

-- The ledger behind the monthly avatar-minutes allowance: one row per finished render (the video's real length).
CREATE TABLE IF NOT EXISTS avatar_usage (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  job_id TEXT,
  kind TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_avatar_usage_academy ON avatar_usage(academy_id, created_at);

-- Per course: who presents it and whether learners may ask the presenter questions.
CREATE TABLE IF NOT EXISTS avatar_course_settings (
  course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  presenter_id TEXT,
  qa_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- ---------- Avatar library and the hosted avatar provider (Anam; lib/anamApi.ts, lib/avatarAnam.ts, lib/avatarLive.ts) ----------
-- The platform's curated avatars: academies pick one of these (no upload needed). voices_json maps a language code to the provider's voice id.
CREATE TABLE IF NOT EXISTS avatar_library (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'anam',
  provider_avatar_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT 'neutral',
  image_url TEXT NOT NULL DEFAULT '',
  voices_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_avatar_library_avatar ON avatar_library(provider, provider_avatar_id);
-- A presenter that points at a library avatar has library_id set (and no photo of its own).
ALTER TABLE avatar_presenters ADD COLUMN IF NOT EXISTS library_id TEXT;
-- Which renderer made a job: 'worker' (our own GPU worker) or 'anam' (hosted). provider_ref is the provider's own id for the render.
ALTER TABLE avatar_jobs ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'worker';
ALTER TABLE avatar_jobs ADD COLUMN IF NOT EXISTS provider_ref TEXT;
ALTER TABLE avatar_jobs ADD COLUMN IF NOT EXISTS provider_avatar TEXT;
ALTER TABLE avatar_jobs ADD COLUMN IF NOT EXISTS provider_voice TEXT;
CREATE INDEX IF NOT EXISTS idx_avatar_jobs_provider ON avatar_jobs(provider, status);
-- One live "ask the presenter" conversation. seconds is set when it ends (or is settled after its time limit); until then max_seconds is reserved.
CREATE TABLE IF NOT EXISTS avatar_live (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  presenter_id TEXT,
  max_seconds INTEGER NOT NULL,
  questions INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  seconds INTEGER
);
CREATE INDEX IF NOT EXISTS idx_avatar_live_user ON avatar_live(user_id, started_at);
CREATE INDEX IF NOT EXISTS idx_avatar_live_academy ON avatar_live(academy_id, started_at);

-- Pass 78: avatars are open to every academy. These two columns used to carry the retired Digital tutor's plan limits, and a 0 left over
-- from then would silently switch avatars off for a plan or an academy. Once, a 0 becomes "use the default" (blank). Anything the Super
-- Admin sets afterwards, including a 0, is kept.
UPDATE subscription_plans SET tutor_monthly_minutes = NULL
  WHERE tutor_monthly_minutes = 0 AND NOT EXISTS (SELECT 1 FROM platform_settings WHERE key = 'avatar_minutes_open_to_all');
UPDATE academies SET tutor_minutes_override = NULL
  WHERE tutor_minutes_override = 0 AND NOT EXISTS (SELECT 1 FROM platform_settings WHERE key = 'avatar_minutes_open_to_all');
INSERT INTO platform_settings (key, value, updated_at) VALUES ('avatar_minutes_open_to_all', '1', '2026-12-08T00:00:00.000Z') ON CONFLICT (key) DO NOTHING;

-- A change proposed by the content development agent. Nothing the agent
-- produces touches a real module or course until a person approves it:
-- the proposal sits here as PENDING, and only approveAgentDraft applies it.
-- previous_json keeps what was replaced so an approved edit can be restored.
CREATE TABLE IF NOT EXISTS ai_drafts (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL, -- IMPROVE_TEXT | REBUILD_FILE | NEW_MODULE
  instruction TEXT NOT NULL,
  target_module_id TEXT,
  target_course_id TEXT,
  kind TEXT NOT NULL, -- TEXT | SLIDES | DOCUMENT
  title TEXT NOT NULL,
  proposal_json TEXT NOT NULL,
  previous_json TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED | RESTORED
  result_module_id TEXT,
  decided_by TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_drafts_academy_status ON ai_drafts(academy_id, status, created_at);

-- Modules planned by "Generate with AI" are built one per request (Netlify cuts
-- a request off at about 30 seconds, and a PowerPoint + Word pair takes a while),
-- so the plan is saved as a queue of jobs that the admin's browser works through.
CREATE TABLE IF NOT EXISTS ai_build_jobs (
  id TEXT PRIMARY KEY,
  seq BIGSERIAL,
  batch_id TEXT NOT NULL,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  slot INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | DONE | FAILED
  rich_count INTEGER NOT NULL DEFAULT 0,
  fallback_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_build_jobs_academy ON ai_build_jobs(academy_id, status, seq);
-- A failed job whose message the admin has dismissed (it stays failed, but stops showing on screen; "Try again" clears this).
ALTER TABLE ai_build_jobs ADD COLUMN IF NOT EXISTS dismissed INTEGER NOT NULL DEFAULT 0;

-- ---------- Activities and resources (Moodle-style picker) ----------
-- New modules.content_type values: PAGE | BOOK | FOLDER | MEDIA | ASSIGNMENT |
-- CHOICE | FORUM | GLOSSARY | LESSON. Their static settings (chapters, glossary
-- terms, poll options, due dates...) live in modules.config_json; what
-- learners do (submissions, votes, posts, lesson answers) lives in the
-- tables below. Every row is tied to a module, which belongs to one academy.
ALTER TABLE modules ADD COLUMN IF NOT EXISTS config_json TEXT;
-- Optional picture for a module (storage key); without one a default picture matched to its title is shown.
ALTER TABLE modules ADD COLUMN IF NOT EXISTS image_path TEXT;

-- ---------- Course types, level and study time ----------
-- Every course is one of three types (self-paced training, certification
-- pathway, instructor-led course). Existing courses become self-paced.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS course_type TEXT NOT NULL DEFAULT 'SELF_PACED';
ALTER TABLE courses ADD COLUMN IF NOT EXISTS level TEXT NOT NULL DEFAULT 'BEGINNER';
-- 0 = not set (the card then adds up the modules' minutes instead).
ALTER TABLE courses ADD COLUMN IF NOT EXISTS study_hours DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS study_minutes INTEGER NOT NULL DEFAULT 0;
-- Which of the three types the academy shows learners (comma separated).
ALTER TABLE academies ADD COLUMN IF NOT EXISTS enabled_course_types TEXT NOT NULL DEFAULT 'SELF_PACED,CERTIFICATION,INSTRUCTOR_LED';

-- Deleting a module that learners have already completed used to fail with a
-- foreign-key error (module_completions.module_id had no ON DELETE CASCADE).
-- Recreate that one constraint with the cascade, once.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'module_completions_module_id_fkey' AND confdeltype <> 'c'
  ) THEN
    ALTER TABLE module_completions DROP CONSTRAINT module_completions_module_id_fkey;
    ALTER TABLE module_completions
      ADD CONSTRAINT module_completions_module_id_fkey FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS module_files (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_mime TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_module_files_module ON module_files(module_id, order_index);

CREATE TABLE IF NOT EXISTS assignment_submissions (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES users(id),
  submission_text TEXT,
  file_path TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER,
  status TEXT NOT NULL DEFAULT 'SUBMITTED', -- SUBMITTED | GRADED
  grade INTEGER,
  feedback TEXT,
  graded_by TEXT REFERENCES users(id),
  graded_at TEXT,
  submitted_at TEXT NOT NULL,
  UNIQUE(module_id, learner_id)
);

CREATE TABLE IF NOT EXISTS choice_responses (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES users(id),
  option_index INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(module_id, learner_id)
);

CREATE TABLE IF NOT EXISTS forum_posts (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id),
  parent_id TEXT REFERENCES forum_posts(id) ON DELETE CASCADE,
  subject TEXT,
  body TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_forum_posts_module ON forum_posts(module_id, created_at);

CREATE TABLE IF NOT EXISTS lesson_progress (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES users(id),
  answers_json TEXT NOT NULL DEFAULT '{}',
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(module_id, learner_id)
);

-- ---------- Learning journeys ----------
-- A journey is a "metro map" of pathways: each line is a career pathway or
-- persona, each station a course, a module or a free-form activity, and a
-- station that sits on several lines is an interchange. Lines, stations and
-- stops are saved together from the builder (lib/journeys.ts), so ids here are
-- only ever referenced inside one journey.
CREATE TABLE IF NOT EXISTS learning_journeys (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 0,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_journeys_academy ON learning_journeys(academy_id, order_index);

CREATE TABLE IF NOT EXISTS journey_lines (
  id TEXT PRIMARY KEY,
  journey_id TEXT NOT NULL REFERENCES learning_journeys(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_journey_lines_journey ON journey_lines(journey_id, order_index);

CREATE TABLE IF NOT EXISTS journey_stations (
  id TEXT PRIMARY KEY,
  journey_id TEXT NOT NULL REFERENCES learning_journeys(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- 'COURSE' | 'MODULE' | 'ACTIVITY'
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  module_id TEXT REFERENCES modules(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  link_url TEXT,
  order_index INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_journey_stations_journey ON journey_stations(journey_id, order_index);

CREATE TABLE IF NOT EXISTS journey_stops (
  line_id TEXT NOT NULL REFERENCES journey_lines(id) ON DELETE CASCADE,
  station_id TEXT NOT NULL REFERENCES journey_stations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (line_id, station_id)
);
-- ---------- Indexes for the lookups the app makes on every page ----------
-- Postgres does not index foreign keys by itself. Without these, listing an academy's courses,
-- modules, enrolments or payments scans the whole table, which gets slower as the platform grows.
CREATE INDEX IF NOT EXISTS idx_users_academy_role ON users(academy_id, role);
CREATE INDEX IF NOT EXISTS idx_courses_academy ON courses(academy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_modules_academy ON modules(academy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_course_modules_module ON course_modules(module_id);
CREATE INDEX IF NOT EXISTS idx_course_instructors_instructor ON course_instructors(instructor_id);
CREATE INDEX IF NOT EXISTS idx_module_instructors_instructor ON module_instructors(instructor_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_academy ON enrollments(academy_id, enrolled_at);
CREATE INDEX IF NOT EXISTS idx_enrollments_learner ON enrollments(learner_id);
CREATE INDEX IF NOT EXISTS idx_module_completions_module ON module_completions(module_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_payments_academy ON payments(academy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_learner ON payments(learner_id);
CREATE INDEX IF NOT EXISTS idx_invoices_academy ON subscription_invoices(academy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_quizzes_academy ON quizzes(academy_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_learner ON quiz_attempts(learner_id, quiz_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_enrollment ON quiz_attempts(enrollment_id);
CREATE INDEX IF NOT EXISTS idx_certificates_academy ON certificates(academy_id);
CREATE INDEX IF NOT EXISTS idx_certificates_learner ON certificates(learner_id);
CREATE INDEX IF NOT EXISTS idx_scorm_packages_academy ON scorm_packages(academy_id);
CREATE INDEX IF NOT EXISTS idx_assignment_submissions_module ON assignment_submissions(module_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_module ON lesson_progress(module_id);

-- One-time sign-in codes emailed to the platform owner (Super Admin two-step login). Only a keyed hash of the code is kept.
CREATE TABLE IF NOT EXISTS super_admin_login_codes (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sa_login_codes_admin ON super_admin_login_codes(admin_id, created_at);
-- What a code is for: 'login' (second step of signing in) or 'password' (confirming a password change). A code only works for its own purpose.
ALTER TABLE super_admin_login_codes ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'login';

-- Failed sign-ins, sign-ups and reset requests, per hashed address/email (lib/rateLimit.ts).
CREATE TABLE IF NOT EXISTS auth_attempts (
  id TEXT PRIMARY KEY,
  bucket TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_bucket ON auth_attempts(bucket, created_at);
-- Sign-in looks accounts up by academy + lower(email); without this the lookup scans the academy's users.
CREATE INDEX IF NOT EXISTS idx_users_academy_lower_email ON users(academy_id, lower(email));

-- Remembers which version of this schema has already been applied (see ensureSchema).
CREATE TABLE IF NOT EXISTS schema_version (
  id INTEGER PRIMARY KEY,
  hash TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
-- ---------- Top-ups: extra AI actions and avatar minutes bought after the plan's monthly allowance is used (lib/topups.ts) ----------
CREATE TABLE IF NOT EXISTS topup_packs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  price_pence INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_topups (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id),
  pack_id TEXT,
  kind TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  remaining INTEGER NOT NULL,
  price_pence INTEGER NOT NULL,
  stripe_session_id TEXT UNIQUE,
  source TEXT NOT NULL DEFAULT 'stripe',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_topups_academy ON credit_topups(academy_id, kind, created_at);
-- An AI action paid for from top-up credit is not part of the month's plan allowance.
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS topup INTEGER NOT NULL DEFAULT 0;
INSERT INTO topup_packs (id, kind, name, quantity, price_pence, active, sort_order, created_at)
  SELECT 'seed-ai-s', 'ai', 'Small', 50, 900, 1, 1, '2026-01-01T00:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM topup_packs)
  UNION ALL SELECT 'seed-ai-m', 'ai', 'Medium', 200, 2900, 1, 2, '2026-01-01T00:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM topup_packs)
  UNION ALL SELECT 'seed-ai-l', 'ai', 'Large', 500, 5900, 1, 3, '2026-01-01T00:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM topup_packs)
  UNION ALL SELECT 'seed-av-s', 'avatar', 'Small', 30, 2900, 1, 1, '2026-01-01T00:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM topup_packs)
  UNION ALL SELECT 'seed-av-m', 'avatar', 'Medium', 100, 7900, 1, 2, '2026-01-01T00:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM topup_packs)
  UNION ALL SELECT 'seed-av-l', 'avatar', 'Large', 300, 19900, 1, 3, '2026-01-01T00:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM topup_packs);


-- ---------- Accounts: one sign-in (and one account number) for a business, charity or public body that runs one or more academies ----------
-- Every academy is still billed on its own plan; the account only groups them (lib/accounts.ts).
CREATE SEQUENCE IF NOT EXISTS account_number_seq START 100001;
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  account_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sector TEXT NOT NULL DEFAULT 'business',
  owner_name TEXT NOT NULL,
  owner_email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  academy_limit INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_reset_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
ALTER TABLE academies ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES accounts(id);
-- 1 = an academy added to an existing account: no free trial, so its plan has to be paid for before it can be published.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS billed_from_start INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_academies_account ON academies(account_id);
-- The organisation's own details given when it registered (phone and address, JSON) and the Terms it accepted then.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS contact_json TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS terms_version TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS terms_accepted_at TEXT;
-- Set when the account's one free trial has been given to an academy, so deleting that academy can't earn another trial.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS trial_used_at TEXT;
${ACCOUNT_BACKFILL_SQL}
-- Where the Super Admin's sign-in code is emailed (Super Admin -> Settings). Set once here, then changed in the portal.
INSERT INTO platform_settings (key, value, updated_at) VALUES ('super_admin_code_email', 'profaramini@gmail.com', '2026-12-12T00:00:00.000Z') ON CONFLICT (key) DO NOTHING;
-- One time only: a database that was moved to ardavan.amini@essesystems.co.uk (Pass 93) goes back to profaramini@gmail.com. The marker
-- row means an address the owner chooses later in the portal is never overwritten, even if it is the essesystems one again.
WITH marker AS (
  INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_code_email_back_to_gmail', '1', '2026-12-15T00:00:00.000Z') ON CONFLICT (key) DO NOTHING RETURNING key
)
UPDATE platform_settings SET value = 'profaramini@gmail.com', updated_at = '2026-12-15T00:00:00.000Z'
 WHERE key = 'super_admin_code_email' AND value = 'ardavan.amini@essesystems.co.uk' AND EXISTS (SELECT 1 FROM marker);

-- ---------- AI agents reporting to the Super Admin (Pass 95) ----------
-- Access keys the scheduled agents use to call /api/agents/*. Only a SHA-256 hash is kept; the key itself is shown once.
CREATE TABLE IF NOT EXISTS agent_tokens (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
-- What an agent says after each run: a short summary, a status and (for sales / marketing) a few numbers.
CREATE TABLE IF NOT EXISTS agent_reports (
  id TEXT PRIMARY KEY,
  agent_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'run',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok',
  link TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_reports_agent ON agent_reports(agent_key, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_reports_created ON agent_reports(created_at);
-- Jobs the Super Admin gives an agent. The agent fetches them when it runs and reports done or blocked.
CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  agent_key TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'normal',
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  agent_note TEXT,
  seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_tasks_agent ON agent_tasks(agent_key, status);
-- Market analysis written by the agents: one finding per row.
CREATE TABLE IF NOT EXISTS market_insights (
  id TEXT PRIMARY KEY,
  agent_key TEXT NOT NULL,
  segment TEXT NOT NULL DEFAULT 'general',
  topic TEXT NOT NULL,
  headline TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  impact TEXT NOT NULL DEFAULT 'medium',
  source_url TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_insights_created ON market_insights(created_at);

-- ---------- Learning insights agent (Pass 96) ----------
-- One saved analysis per run for an academy admin: the anonymised numbers the agent looked at and what it suggested.
-- Holds no learner names or emails (see lib/insights.ts). Only the latest reports are kept.
CREATE TABLE IF NOT EXISTS insight_reports (
  id TEXT PRIMARY KEY,
  academy_id TEXT NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  requested_by TEXT,
  source TEXT NOT NULL DEFAULT 'ai',          -- ai | rules (rule-based fallback)
  summary TEXT NOT NULL DEFAULT '',
  signals_json TEXT NOT NULL,
  findings_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_insight_reports_academy ON insight_reports(academy_id, created_at);

-- ---------- Insights readers: people who registered (name + verified email) to read the full articles on the public site (lib/articleReaders.ts) ----------
CREATE TABLE IF NOT EXISTS article_readers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_key TEXT NOT NULL UNIQUE,
  first_article TEXT,
  marketing_consent_at TEXT,
  privacy_ack_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
-- One emailed code per request. Only a keyed hash of the code is kept. The name and choices typed on the form wait here until the code is confirmed.
CREATE TABLE IF NOT EXISTS article_reader_codes (
  id TEXT PRIMARY KEY,
  email_key TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  pending_name TEXT,
  pending_marketing INTEGER NOT NULL DEFAULT 0,
  pending_article TEXT,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_article_reader_codes_email ON article_reader_codes (email_key);

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_key TEXT NOT NULL UNIQUE,
  name TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  source TEXT,
  consent_at TEXT NOT NULL,
  confirmed_at TEXT,
  unsubscribed_at TEXT,
  last_confirm_sent_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_newsletter_subscribers_status ON newsletter_subscribers(status);

CREATE TABLE IF NOT EXISTS newsletter_issues (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  intro TEXT NOT NULL DEFAULT '',
  article_slugs TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS newsletter_deliveries (
  issue_id TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (issue_id, subscriber_id)
);
`;

let schemaReady: Promise<void> | undefined;

// Any number of function instances start at once after a deploy, and each runs this
// schema. Two sessions creating the same new table at the same moment fail with
// "duplicate key value violates unique constraint pg_type_typname_nsp_index" (or a
// deadlock), which used to leave that instance returning 500s. So the schema runs in
// one transaction behind a transaction-level advisory lock (works through Neon's
// connection pooler too): instances take turns, and the later ones find everything
// already there. Known races are retried, and a failure is never cached.
const SCHEMA_LOCK_KEY = 7_240_131;
const RETRYABLE = new Set(["23505", "40P01", "42P07", "40001", "55P03"]);

// A fingerprint of the schema text. Once a database has recorded it, a new function instance
// (a "cold start") needs one tiny query to know the schema is current, instead of replaying ~900
// lines of DDL over the network every time.
const SCHEMA_HASH = createHash("sha256").update(SCHEMA).digest("hex");

async function schemaIsCurrent(): Promise<boolean> {
  try {
    const r = await pool.query("SELECT hash FROM schema_version WHERE id = 1");
    return r.rows[0]?.hash === SCHEMA_HASH;
  } catch {
    return false; // no such table yet (first ever run) or a hiccup: just run the schema
  }
}

async function runSchemaOnce(): Promise<void> {
  if (await schemaIsCurrent()) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [SCHEMA_LOCK_KEY]);
    // node-postgres runs a plain (no-params) query string via the simple query
    // protocol, which supports multiple ;-separated statements in one round trip.
    await client.query(SCHEMA);
    await client.query(
      "INSERT INTO schema_version (id, hash, applied_at) VALUES (1, $1, $2) ON CONFLICT (id) DO UPDATE SET hash = excluded.hash, applied_at = excluded.applied_at",
      [SCHEMA_HASH, new Date().toISOString()]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function runSchema(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runSchemaOnce();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "";
      if (attempt >= 4 || !RETRYABLE.has(code)) throw err;
      await new Promise((r) => setTimeout(r, 150 * attempt + Math.random() * 250));
    }
  }
}

/** Ensures the schema exists. Safe to call repeatedly — every statement is idempotent. */
export function ensureSchema(): Promise<void> {
  // On Cloudflare, a promise started by one request can't be awaited safely by another, so each
  // request checks for itself (one tiny query once the schema is current, see schemaIsCurrent).
  if (cloudflareEnv()) return schemaChecked();
  if (!schemaReady) {
    schemaReady = runSchema().catch((err) => {
      schemaReady = undefined; // try again on the next call instead of failing for good
      throw err;
    });
  }
  return schemaReady;
}

// Per-Worker-isolate memo of "the schema is already current": a plain boolean, so it is safe to share
// between requests, unlike a promise.
let schemaKnownCurrent = false;
async function schemaChecked(): Promise<void> {
  if (schemaKnownCurrent) return;
  await runSchema();
  schemaKnownCurrent = true;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}
