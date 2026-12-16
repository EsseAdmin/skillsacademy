import { queryAll, queryOne, exec, newId, nowIso, withTransaction } from "./db";
import { normalizeLang } from "./i18n";
import { normalizeCourseType, normalizeLevel, normalizeHours, serializeEnabledTypes, DEFAULT_MODULE_MINUTES, type CourseType, type CourseLevel } from "./courseTypes";

// ---------- Types ----------
export type Role = "SUPER_ADMIN" | "ACADEMY_ADMIN" | "INSTRUCTOR" | "LEARNER";

export interface Template {
  id: string;
  key: string;
  name: string;
  description: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  font_heading: string;
  preview_style: string;
  // NULL = one of the built-in presets, available to every academy. Set =
  // a custom template a specific academy created for its own branding.
  academy_id: string | null;
}

export interface SubscriptionPlan {
  id: string;
  key: string;
  name: string;
  price_pence: number;
  trial_days: number;
  max_learners: number | null;
  max_instructors: number | null;
  max_courses: number | null;
  features_json: string;
  is_active: number;
  sort_order: number;
  // Set once this plan has been provisioned in Stripe (see lib/stripe.ts's
  // ensureStripePrice) — either lazily on first real subscribe, or eagerly
  // via the super-admin "Sync to Stripe" action. NULL until then.
  stripe_product_id: string | null;
  stripe_price_id: string | null;
  // Monthly cap on AI calls for academies on this plan. NULL = use the
  // built-in default for the plan (see lib/aiUsage.ts).
  ai_monthly_limit: number | null;
  // Monthly Digital Human tutor minutes for academies on this plan. NULL = the built-in default (lib/tutor.ts).
  tutor_monthly_minutes: number | null;
  created_at: string;
  updated_at: string;
}

export interface Academy {
  id: string;
  slug: string;
  name: string;
  sector: string;
  template_id: string;
  plan_id: string;
  subscription_status: string;
  trial_ends_at: string;
  logo_text: string;
  contact_email: string;
  is_deleted: number;
  // 'en' | 'fr' | 'es' | 'de' | 'pt': the language learners see (lib/i18n) and AI content is written in.
  language: string;
  // Comma separated course types shown to learners (see lib/courseTypes.ts).
  enabled_course_types: string;
  is_published: number;
  hero_headline: string;
  hero_tagline: string;
  about_text: string;
  // Uploaded business logo (storage key) and the 'What you'll learn' points, one per line.
  logo_image_path: string | null;
  learn_items: string;
  custom_domain: string | null;
  custom_domain_verification_token: string | null;
  custom_domain_verified_at: string | null;
  // Real Stripe billing (see lib/actions/billing.ts). NULL until the
  // academy admin has gone through Stripe Checkout at least once.
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  // The account (lib/accounts.ts) this academy belongs to; billed_from_start = 1 for an academy added to an existing account.
  account_id: string | null;
  billed_from_start: number;
  // Set when the academy admin asks to cancel and have the academy deleted.
  // cancellation_billing: 'stopped' (Stripe will take no further payments) or
  // 'none' (there was no paid subscription to stop). cancellation_notified_at
  // is when the email to the platform admins was accepted by the mail provider.
  analytics_digest: number;
  analytics_digest_sent_at: string | null;
  cancellation_requested_at: string | null;
  terms_version: string | null;
  terms_accepted_at: string | null;
  terms_accepted_by: string | null;
  company_name: string | null;
  contact_phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  address_town: string | null;
  address_postcode: string | null;
  address_country: string | null;
  cancellation_reason: string | null;
  cancellation_access_until: string | null;
  cancellation_billing: string | null;
  cancellation_notified_at: string | null;
  // When the academy will be (or was) archived automatically after a cancellation request.
  cancellation_archive_at: string | null;
  cancellation_archived_at: string | null;
  // Complimentary (free) access, granted only by the Super Admin (see lib/complimentary.ts).
  is_complimentary: number;
  complimentary_until: string | null;
  complimentary_note: string | null;
  // Super Admin override of the monthly AI allowance (null = the plan's allowance).
  ai_limit_override: number | null;
  // Super Admin override of the monthly tutor minutes (null = the plan's allowance).
  tutor_minutes_override: number | null;
  complimentary_granted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SiteBlock {
  id: string;
  academy_id: string;
  block_type: "TEXT" | "IMAGE" | "VIDEO" | "NEWS" | "LEARN";
  title: string;
  body_text: string | null;
  image_path: string | null;
  video_url: string | null;
  is_published: number;
  order_index: number;
  created_at: string;
  updated_at: string;
}

export interface AppUser {
  id: string;
  academy_id: string | null;
  role: Role;
  name: string;
  email: string;
  password_hash: string;
  is_active: number;
  // NULL until the person clicks the emailed verification link (or, for
  // seeded demo users, set directly at seed time). Login is blocked while
  // this is NULL — see lib/actions/auth.ts#tenantLogin.
  email_verified_at: string | null;
  self_registered: number;
  email_unsubscribed_at: string | null;
  created_at: string;
}

export interface Course {
  id: string;
  /** Position among the academy's courses (lowest first); set with the Move buttons on the Courses page. */
  sort_order: number;
  academy_id: string;
  created_by: string;
  title: string;
  description: string;
  category: string;
  price_pence: number;
  /** Where learners pay (the academy's own website / payment system). Optional; the platform takes no payments. */
  payment_url: string | null;
  is_published: number;
  cover_emoji: string;
  cover_image_path: string | null;
  estimated_time: string;
  // SELF_PACED | CERTIFICATION | INSTRUCTOR_LED, a level, and the hours of study (0 = not set).
  course_type: CourseType;
  level: CourseLevel;
  study_hours: number;
  certification_enabled: number;
  created_at: string;
  updated_at: string;
}

export type ModuleContentType =
  | "TEXT" | "URL" | "FILE" | "VIDEO" | "LIVE_SESSION" | "QUIZ" | "SCORM"
  | "PAGE" | "BOOK" | "FOLDER" | "MEDIA" | "ASSIGNMENT" | "CHOICE" | "FORUM" | "GLOSSARY" | "LESSON"
  // A container: ordered sections, each holding activities/resources (see module_sections).
  | "SECTIONS";

export interface ModuleRow {
  id: string;
  academy_id: string;
  created_by: string;
  title: string;
  description: string;
  content_type: ModuleContentType;
  content_text: string | null;
  content_url: string | null;
  file_path: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  live_provider: "zoom" | "microsoft" | null;
  live_meeting_id: string | null;
  live_join_url: string | null;
  live_start_url: string | null;
  live_start_time: string | null;
  live_duration_minutes: number | null;
  live_password: string | null;
  config_json: string | null;
  image_path: string | null;
  // Expected minutes of study (0 = not set).
  study_minutes: number;
  // Set when this module is an activity/resource inside a section of a SECTIONS module (never listed in the library or a course directly).
  parent_module_id: string | null;
  section_id: string | null;
  item_order: number;
  created_at: string;
  updated_at: string;
}

export interface Enrollment {
  id: string;
  academy_id: string;
  course_id: string;
  learner_id: string;
  status: string;
  payment_status: string;
  progress_pct: number;
  enrolled_at: string;
}

// ---------- Templates ----------
export const Templates = {
  // Preset templates only (academy_id IS NULL) — used wherever there's no
  // specific academy in context yet (signup, super-admin, seeding).
  // Pass academyId to also include that academy's own custom templates.
  async all(academyId?: string): Promise<Template[]> {
    if (academyId) {
      return queryAll<Template>(
        "SELECT * FROM templates WHERE academy_id IS NULL OR academy_id = $1 ORDER BY (academy_id IS NOT NULL), name",
        [academyId]
      );
    }
    return queryAll<Template>("SELECT * FROM templates WHERE academy_id IS NULL ORDER BY name");
  },
  async byId(id: string): Promise<Template | undefined> {
    return queryOne<Template>("SELECT * FROM templates WHERE id = $1", [id]);
  },
  async listCustomByAcademy(academyId: string): Promise<Template[]> {
    return queryAll<Template>("SELECT * FROM templates WHERE academy_id = $1 ORDER BY name", [academyId]);
  },
  async createCustom(input: {
    academy_id: string;
    name: string;
    description: string;
    primary_color: string;
    secondary_color: string;
    accent_color: string;
    font_heading: string;
  }): Promise<Template> {
    const id = newId();
    // Presets use short human keys ("navy-gold" etc); custom templates are
    // scoped to one academy so a random suffix is enough to keep the
    // required-unique `key` column collision-free.
    const key = `custom-${id}`;
    await exec(
      `INSERT INTO templates (id, key, name, description, primary_color, secondary_color, accent_color, font_heading, preview_style, academy_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        key,
        input.name,
        input.description,
        input.primary_color,
        input.secondary_color,
        input.accent_color,
        input.font_heading,
        "custom",
        input.academy_id,
      ]
    );
    return (await Templates.byId(id))!;
  },
  // Only ever deletes a template that (a) belongs to this academy and (b) is
  // actually a custom one — academy_id = $2 already rules out presets, since
  // presets always have academy_id NULL.
  async removeCustom(id: string, academyId: string): Promise<void> {
    await exec("DELETE FROM templates WHERE id = $1 AND academy_id = $2", [id, academyId]);
  },
};

// ---------- Subscription Plans ----------
export const Plans = {
  async all(activeOnly = false): Promise<SubscriptionPlan[]> {
    const sql = activeOnly
      ? "SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY sort_order"
      : "SELECT * FROM subscription_plans ORDER BY sort_order";
    return queryAll<SubscriptionPlan>(sql);
  },
  async byId(id: string): Promise<SubscriptionPlan | undefined> {
    return queryOne<SubscriptionPlan>("SELECT * FROM subscription_plans WHERE id = $1", [id]);
  },
  async byKey(key: string): Promise<SubscriptionPlan | undefined> {
    return queryOne<SubscriptionPlan>("SELECT * FROM subscription_plans WHERE key = $1", [key]);
  },
  async create(input: {
    key: string;
    name: string;
    price_pence: number;
    trial_days: number;
    max_learners: number | null;
    max_instructors: number | null;
    max_courses: number | null;
    ai_monthly_limit?: number | null;
    tutor_monthly_minutes?: number | null;
    features: string[];
    sort_order: number;
  }): Promise<SubscriptionPlan> {
    const id = newId();
    const now = nowIso();
    await exec(
      `INSERT INTO subscription_plans (id, key, name, price_pence, trial_days, max_learners, max_instructors, max_courses, features_json, sort_order, ai_monthly_limit, tutor_monthly_minutes, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        input.key,
        input.name,
        input.price_pence,
        input.trial_days,
        input.max_learners,
        input.max_instructors,
        input.max_courses,
        JSON.stringify(input.features),
        input.sort_order,
        input.ai_monthly_limit ?? null,
        input.tutor_monthly_minutes ?? null,
        now,
        now,
      ]
    );
    return (await Plans.byId(id))!;
  },
  async update(
    id: string,
    patch: Partial<{
      name: string;
      price_pence: number;
      trial_days: number;
      max_learners: number | null;
      max_instructors: number | null;
      max_courses: number | null;
      ai_monthly_limit: number | null;
      tutor_monthly_minutes: number | null;
      features: string[];
      is_active: boolean;
      sort_order: number;
    }>
  ): Promise<SubscriptionPlan | undefined> {
    const current = await Plans.byId(id);
    if (!current) return undefined;
    const name = patch.name ?? current.name;
    const price_pence = patch.price_pence ?? current.price_pence;
    const trial_days = patch.trial_days ?? current.trial_days;
    const max_learners = patch.max_learners !== undefined ? patch.max_learners : current.max_learners;
    const max_instructors =
      patch.max_instructors !== undefined ? patch.max_instructors : current.max_instructors;
    const max_courses = patch.max_courses !== undefined ? patch.max_courses : current.max_courses;
    const ai_monthly_limit = patch.ai_monthly_limit !== undefined ? patch.ai_monthly_limit : current.ai_monthly_limit;
    const tutor_monthly_minutes = patch.tutor_monthly_minutes !== undefined ? patch.tutor_monthly_minutes : current.tutor_monthly_minutes;
    const features_json = patch.features ? JSON.stringify(patch.features) : current.features_json;
    const is_active = patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : current.is_active;
    const sort_order = patch.sort_order ?? current.sort_order;
    await exec(
      `UPDATE subscription_plans SET name=$1, price_pence=$2, trial_days=$3, max_learners=$4, max_instructors=$5, max_courses=$6, features_json=$7, is_active=$8, sort_order=$9, ai_monthly_limit=$10, tutor_monthly_minutes=$11, updated_at=$12 WHERE id=$13`,
      [name, price_pence, trial_days, max_learners, max_instructors, max_courses, features_json, is_active, sort_order, ai_monthly_limit, tutor_monthly_minutes, nowIso(), id]
    );
    return Plans.byId(id);
  },
  /** Sets the free-trial length on every plan (active or not) in one go. */
  async setTrialDaysForAll(days: number): Promise<void> {
    await exec("UPDATE subscription_plans SET trial_days = $1, updated_at = $2", [days, nowIso()]);
  },
  async setStripeIds(id: string, stripeProductId: string, stripePriceId: string): Promise<void> {
    await exec("UPDATE subscription_plans SET stripe_product_id=$1, stripe_price_id=$2, updated_at=$3 WHERE id=$4", [
      stripeProductId,
      stripePriceId,
      nowIso(),
      id,
    ]);
  },
  async delete(id: string): Promise<void> {
    await exec("DELETE FROM subscription_plans WHERE id = $1", [id]);
  },
};

// ---------- Academies ----------
export const Academies = {
  async all(includeDeleted = false): Promise<Academy[]> {
    const sql = includeDeleted
      ? "SELECT * FROM academies ORDER BY created_at DESC"
      : "SELECT * FROM academies WHERE is_deleted = 0 ORDER BY created_at DESC";
    return queryAll<Academy>(sql);
  },
  /** Records that the creator accepted a version of the Terms & Conditions. */
  async recordContact(id: string, c: { phone: string; line1: string; line2: string; town: string; postcode: string; country: string }, companyName?: string): Promise<void> {
    await exec(
      "UPDATE academies SET contact_phone=$1, address_line1=$2, address_line2=$3, address_town=$4, address_postcode=$5, address_country=$6, company_name=$7 WHERE id=$8",
      [c.phone, c.line1, c.line2 || null, c.town, c.postcode, c.country, companyName || null, id]
    );
  },
  /** The academy admin's Account Settings: company, academy name, contact email, telephone and address in one update. */
  async updateAccount(id: string, a: { companyName: string; name: string; logoText: string; contactEmail: string; contact: { phone: string; line1: string; line2: string; town: string; postcode: string; country: string } }): Promise<void> {
    await exec(
      "UPDATE academies SET company_name=$1, name=$2, logo_text=$3, contact_email=$4, contact_phone=$5, address_line1=$6, address_line2=$7, address_town=$8, address_postcode=$9, address_country=$10, updated_at=$11 WHERE id=$12",
      [a.companyName || null, a.name, a.logoText, a.contactEmail, a.contact.phone, a.contact.line1, a.contact.line2 || null, a.contact.town, a.contact.postcode, a.contact.country, nowIso(), id]
    );
  },
  async recordTerms(id: string, version: string, acceptedBy: string): Promise<void> {
    await exec("UPDATE academies SET terms_version = $1, terms_accepted_at = $2, terms_accepted_by = $3 WHERE id = $4", [version, nowIso(), acceptedBy, id]);
  },
  /** How many academies are live (a count only: the home page must not load every academy row to show a number). */
  async countLive(): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM academies WHERE is_deleted = 0"))?.n ?? 0;
  },
  async byId(id: string): Promise<Academy | undefined> {
    return queryOne<Academy>("SELECT * FROM academies WHERE id = $1", [id]);
  },
  async bySlug(slug: string): Promise<Academy | undefined> {
    return queryOne<Academy>("SELECT * FROM academies WHERE slug = $1 AND is_deleted = 0", [slug]);
  },
  async slugExists(slug: string): Promise<boolean> {
    return !!(await queryOne("SELECT id FROM academies WHERE slug = $1", [slug]));
  },
  async create(input: {
    slug: string;
    name: string;
    sector: string;
    template_id: string;
    plan_id: string;
    trial_days: number;
    logo_text: string;
    contact_email: string;
    language?: string;
  }): Promise<Academy> {
    const id = newId();
    const now = nowIso();
    const trialEnds = new Date(Date.now() + input.trial_days * 24 * 60 * 60 * 1000).toISOString();
    await exec(
      `INSERT INTO academies (id, slug, name, sector, template_id, plan_id, subscription_status, trial_ends_at, logo_text, contact_email, language, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'trialing', $7, $8, $9, $10, $11, $12)`,
      [id, input.slug, input.name, input.sector, input.template_id, input.plan_id, trialEnds, input.logo_text, input.contact_email, normalizeLang(input.language), now, now]
    );
    return (await Academies.byId(id))!;
  },
  async update(
    id: string,
    patch: Partial<{
      name: string;
      template_id: string;
      plan_id: string;
      subscription_status: string;
      logo_text: string;
      is_published: boolean;
      hero_headline: string;
      hero_tagline: string;
      about_text: string;
      learn_items: string;
    }>
  ): Promise<Academy | undefined> {
    const current = await Academies.byId(id);
    if (!current) return undefined;
    const name = patch.name ?? current.name;
    const template_id = patch.template_id ?? current.template_id;
    const plan_id = patch.plan_id ?? current.plan_id;
    const subscription_status = patch.subscription_status ?? current.subscription_status;
    const logo_text = patch.logo_text ?? current.logo_text;
    const is_published = patch.is_published !== undefined ? (patch.is_published ? 1 : 0) : current.is_published;
    const hero_headline = patch.hero_headline ?? current.hero_headline;
    const hero_tagline = patch.hero_tagline ?? current.hero_tagline;
    const about_text = patch.about_text ?? current.about_text;
    const learn_items = patch.learn_items ?? current.learn_items;
    await exec(
      `UPDATE academies SET name=$1, template_id=$2, plan_id=$3, subscription_status=$4, logo_text=$5, is_published=$6, hero_headline=$7, hero_tagline=$8, about_text=$9, learn_items=$10, updated_at=$11 WHERE id=$12`,
      [name, template_id, plan_id, subscription_status, logo_text, is_published, hero_headline, hero_tagline, about_text, learn_items, nowIso(), id]
    );
    return Academies.byId(id);
  },
  /** Sets the language learners see and AI content is written in. */
  async setLanguage(id: string, language: string): Promise<void> {
    await exec("UPDATE academies SET language = $1, updated_at = $2 WHERE id = $3", [normalizeLang(language), nowIso(), id]);
  },
  /** Which of the three course types learners can see (all others are hidden, not deleted). */
  async setEnabledCourseTypes(id: string, types: CourseType[]): Promise<void> {
    await exec("UPDATE academies SET enabled_course_types = $1, updated_at = $2 WHERE id = $3", [serializeEnabledTypes(types), nowIso(), id]);
  },
  /** Sets or clears (null) the uploaded business logo. */
  async setLogoImage(id: string, path: string | null): Promise<void> {
    await exec("UPDATE academies SET logo_image_path = $1, updated_at = $2 WHERE id = $3", [path, nowIso(), id]);
  },
  async softDelete(id: string): Promise<void> {
    await exec("UPDATE academies SET is_deleted = 1, updated_at=$1 WHERE id = $2", [nowIso(), id]);
  },
  async restore(id: string): Promise<void> {
    await exec("UPDATE academies SET is_deleted = 0, updated_at=$1 WHERE id = $2", [nowIso(), id]);
  },
  // Irreversibly erases an academy and everything belonging to it — the
  // "Delete Permanently" action available only from the Deleted academies
  // section, once an academy has already been soft-deleted (see
  // softDelete/restore above). Unlike softDelete, there's no undo after
  // this.
  //
  // Most academy-owned tables reference academies(id) *without* ON DELETE
  // CASCADE (users, courses, modules, enrollments, payments,
  // subscription_invoices) — deliberately, so an accidental
  // `DELETE FROM academies` elsewhere in the app fails loudly with a
  // foreign key error instead of silently wiping tenant data. That means a
  // real permanent delete has to remove dependent rows itself, in an order
  // that respects every foreign key — leaf tables first, then courses/
  // modules, then users, then the academy row itself — all inside one
  // transaction so a failure partway through can't leave the academy's
  // data half-erased.
  async permanentlyDelete(id: string): Promise<void> {
    await withTransaction(async (run) => {
      // Cascades (via ON DELETE CASCADE) to quiz_questions, quiz_options,
      // and any quiz_attempts tied to these quizzes.
      await run("DELETE FROM quizzes WHERE academy_id = $1", [id]);
      // Cascades to scorm_attempts.
      await run("DELETE FROM scorm_packages WHERE academy_id = $1", [id]);
      await run("DELETE FROM certificates WHERE academy_id = $1", [id]);
      await run("DELETE FROM academy_integrations WHERE academy_id = $1", [id]);
      await run("DELETE FROM site_blocks WHERE academy_id = $1", [id]);
      await run("DELETE FROM academy_pages WHERE academy_id = $1", [id]);
      await run("DELETE FROM academy_page_versions WHERE academy_id = $1", [id]);
      // Cascades to journey_lines, journey_stations and journey_stops.
      await run("DELETE FROM learning_journeys WHERE academy_id = $1", [id]);
      await run("DELETE FROM ai_drafts WHERE academy_id = $1", [id]);
      await run("DELETE FROM insight_reports WHERE academy_id = $1", [id]);
      await run("DELETE FROM ai_build_jobs WHERE academy_id = $1", [id]);
      await run("DELETE FROM ai_usage WHERE academy_id = $1", [id]);
      await run("DELETE FROM credit_topups WHERE academy_id = $1", [id]);
      await run("DELETE FROM payments WHERE academy_id = $1", [id]);
      await run("DELETE FROM subscription_invoices WHERE academy_id = $1", [id]);
      // Cascades to module_completions.
      await run("DELETE FROM enrollments WHERE academy_id = $1", [id]);
      // Cascades to course_modules and course_instructors.
      await run("DELETE FROM courses WHERE academy_id = $1", [id]);
      // Cascades to any remaining module_instructors.
      await run("DELETE FROM modules WHERE academy_id = $1", [id]);
      // Cascades to password_reset_tokens. Safe now — every other table
      // that pointed at these users (courses.created_by, enrollments,
      // payments, quiz/scorm attempts, certificates, academy_integrations)
      // has already been cleared above.
      await run("DELETE FROM users WHERE academy_id = $1", [id]);
      await run("DELETE FROM academies WHERE id = $1", [id]);
      // Only now: academies.template_id points at a template, and an academy
      // that switched to its own custom template (every "Generate with AI"
      // academy does) would otherwise block this delete with a foreign-key
      // error. Built-in presets have academy_id NULL and are never touched.
      await run("DELETE FROM templates WHERE academy_id = $1", [id]);
    });
  },
  // Only ever returns an academy whose domain has actually passed DNS
  // ownership verification — an unverified custom_domain value alone (set
  // but never proven) must not route traffic.
  async byCustomDomain(domain: string): Promise<Academy | undefined> {
    return queryOne<Academy>(
      "SELECT * FROM academies WHERE custom_domain = $1 AND custom_domain_verified_at IS NOT NULL AND is_deleted = 0",
      [domain.toLowerCase()]
    );
  },
  async setCustomDomain(id: string, domain: string, token: string): Promise<void> {
    // Changing the domain always resets verification — a new domain hasn't
    // been proven yet, even if a previous one on this academy was.
    await exec(
      "UPDATE academies SET custom_domain=$1, custom_domain_verification_token=$2, custom_domain_verified_at=NULL, updated_at=$3 WHERE id=$4",
      [domain.toLowerCase(), token, nowIso(), id]
    );
  },
  async markCustomDomainVerified(id: string): Promise<void> {
    await exec("UPDATE academies SET custom_domain_verified_at=$1, updated_at=$1 WHERE id=$2", [nowIso(), id]);
  },
  async removeCustomDomain(id: string): Promise<void> {
    await exec(
      "UPDATE academies SET custom_domain=NULL, custom_domain_verification_token=NULL, custom_domain_verified_at=NULL, updated_at=$1 WHERE id=$2",
      [nowIso(), id]
    );
  },
  async byStripeCustomerId(stripeCustomerId: string): Promise<Academy | undefined> {
    return queryOne<Academy>("SELECT * FROM academies WHERE stripe_customer_id = $1", [stripeCustomerId]);
  },
  async setStripeCustomer(id: string, stripeCustomerId: string): Promise<void> {
    await exec("UPDATE academies SET stripe_customer_id=$1, updated_at=$2 WHERE id=$3", [stripeCustomerId, nowIso(), id]);
  },
  // Called from the Stripe webhook once a Checkout Session or subscription
  // event confirms real payment — updates the plan/status together so an
  // academy that changed plans mid-checkout ends up on the plan it actually
  // paid for, not whatever it had before.
  async setStripeSubscription(
    id: string,
    input: { stripeSubscriptionId: string; subscriptionStatus: string; planId?: string }
  ): Promise<void> {
    const current = await Academies.byId(id);
    if (!current) return;
    const plan_id = input.planId ?? current.plan_id;
    await exec(
      "UPDATE academies SET stripe_subscription_id=$1, subscription_status=$2, plan_id=$3, updated_at=$4 WHERE id=$5",
      [input.stripeSubscriptionId, input.subscriptionStatus, plan_id, nowIso(), id]
    );
  },
  async setCancellationRequest(
    id: string,
    input: { reason: string; accessUntil: string | null; billing: "stopped" | "none"; archiveAt: string }
  ): Promise<void> {
    await exec(
      `UPDATE academies SET cancellation_requested_at=$1, cancellation_reason=$2, cancellation_access_until=$3,
         cancellation_billing=$4, cancellation_notified_at=NULL, cancellation_archive_at=$6,
         cancellation_archived_at=NULL, updated_at=$1 WHERE id=$5`,
      [nowIso(), input.reason, input.accessUntil, input.billing, id, input.archiveAt]
    );
  },
  /** Cancelled academies whose 24 hours are up and which haven't been archived yet. */
  async dueForArchive(): Promise<Academy[]> {
    return queryAll<Academy>(
      "SELECT * FROM academies WHERE cancellation_requested_at IS NOT NULL AND is_deleted = 0 AND cancellation_archive_at IS NOT NULL AND cancellation_archive_at <= $1",
      [nowIso()]
    );
  },
  /** Archives (soft-deletes) one academy; false if somebody else already did. */
  async markArchived(id: string): Promise<boolean> {
    const row = await queryOne<{ id: string }>(
      "UPDATE academies SET is_deleted = 1, cancellation_archived_at = $1, updated_at = $1 WHERE id = $2 AND is_deleted = 0 RETURNING id",
      [nowIso(), id]
    );
    return !!row;
  },
  async markCancellationNotified(id: string): Promise<void> {
    await exec("UPDATE academies SET cancellation_notified_at=$1 WHERE id=$2", [nowIso(), id]);
  },
  /** Super Admin only (the action checks). until = ISO end of the free period, or null for no end. */
  async grantComplimentary(id: string, until: string | null, note: string | null): Promise<void> {
    await exec(
      "UPDATE academies SET is_complimentary=1, complimentary_until=$1, complimentary_note=$2, complimentary_granted_at=$3, updated_at=$3 WHERE id=$4",
      [until, note, nowIso(), id]
    );
  },
  async setAiLimitOverride(id: string, limit: number | null): Promise<void> {
    await exec("UPDATE academies SET ai_limit_override=$1, updated_at=$2 WHERE id=$3", [limit, nowIso(), id]);
  },
  async setTutorMinutesOverride(id: string, minutes: number | null): Promise<void> {
    await exec("UPDATE academies SET tutor_minutes_override=$1, updated_at=$2 WHERE id=$3", [minutes, nowIso(), id]);
  },
  async revokeComplimentary(id: string): Promise<void> {
    await exec(
      "UPDATE academies SET is_complimentary=0, complimentary_until=NULL, complimentary_note=NULL, complimentary_granted_at=NULL, updated_at=$1 WHERE id=$2",
      [nowIso(), id]
    );
  },
  async clearCancellationRequest(id: string): Promise<void> {
    await exec(
      `UPDATE academies SET cancellation_requested_at=NULL, cancellation_reason=NULL, cancellation_access_until=NULL,
         cancellation_billing=NULL, cancellation_notified_at=NULL, cancellation_archive_at=NULL,
         cancellation_archived_at=NULL, updated_at=$1 WHERE id=$2`,
      [nowIso(), id]
    );
  },
  async cancellationRequests(): Promise<Academy[]> {
    return queryAll<Academy>(
      "SELECT * FROM academies WHERE cancellation_requested_at IS NOT NULL AND is_deleted = 0 ORDER BY cancellation_requested_at DESC"
    );
  },
};

// ---------- Academy homepage content blocks ----------
export const SiteBlocks = {
  async byId(id: string): Promise<SiteBlock | undefined> {
    return queryOne<SiteBlock>("SELECT * FROM site_blocks WHERE id = $1", [id]);
  },
  // publishedOnly=true is what the live public site uses; the admin editor
  // passes false so it can also show/manage blocks that are toggled off.
  async listByAcademy(academyId: string, publishedOnly = false): Promise<SiteBlock[]> {
    const sql = publishedOnly
      ? "SELECT * FROM site_blocks WHERE academy_id = $1 AND is_published = 1 ORDER BY order_index ASC"
      : "SELECT * FROM site_blocks WHERE academy_id = $1 ORDER BY order_index ASC";
    return queryAll<SiteBlock>(sql, [academyId]);
  },
  async create(input: {
    academy_id: string;
    block_type: "TEXT" | "IMAGE" | "VIDEO" | "NEWS" | "LEARN";
    title: string;
    body_text?: string | null;
    image_path?: string | null;
    video_url?: string | null;
  }): Promise<SiteBlock> {
    const id = newId();
    const now = nowIso();
    const existing = await SiteBlocks.listByAcademy(input.academy_id);
    await exec(
      `INSERT INTO site_blocks (id, academy_id, block_type, title, body_text, image_path, video_url, is_published, order_index, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9, $10)`,
      [
        id,
        input.academy_id,
        input.block_type,
        input.title,
        input.body_text ?? null,
        input.image_path ?? null,
        input.video_url ?? null,
        existing.length,
        now,
        now,
      ]
    );
    return (await SiteBlocks.byId(id))!;
  },
  async update(
    id: string,
    patch: Partial<{
      title: string;
      body_text: string | null;
      image_path: string | null;
      video_url: string | null;
      is_published: boolean;
    }>
  ): Promise<SiteBlock | undefined> {
    const current = await SiteBlocks.byId(id);
    if (!current) return undefined;
    const title = patch.title ?? current.title;
    const body_text = patch.body_text !== undefined ? patch.body_text : current.body_text;
    const image_path = patch.image_path !== undefined ? patch.image_path : current.image_path;
    const video_url = patch.video_url !== undefined ? patch.video_url : current.video_url;
    const is_published = patch.is_published !== undefined ? (patch.is_published ? 1 : 0) : current.is_published;
    await exec(
      `UPDATE site_blocks SET title=$1, body_text=$2, image_path=$3, video_url=$4, is_published=$5, updated_at=$6 WHERE id=$7`,
      [title, body_text, image_path, video_url, is_published, nowIso(), id]
    );
    return SiteBlocks.byId(id);
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM site_blocks WHERE id = $1", [id]);
  },
  async move(id: string, direction: "up" | "down"): Promise<void> {
    const block = await SiteBlocks.byId(id);
    if (!block) return;
    const siblings = await SiteBlocks.listByAcademy(block.academy_id);
    const idx = siblings.findIndex((b) => b.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) return;
    const other = siblings[swapIdx];
    await exec("UPDATE site_blocks SET order_index=$1, updated_at=$2 WHERE id=$3", [other.order_index, nowIso(), block.id]);
    await exec("UPDATE site_blocks SET order_index=$1, updated_at=$2 WHERE id=$3", [block.order_index, nowIso(), other.id]);
  },
};

// ---------- Users ----------
export const Users = {
  async byId(id: string): Promise<AppUser | undefined> {
    return queryOne<AppUser>("SELECT * FROM users WHERE id = $1", [id]);
  },
  async byAcademyAndEmail(academyId: string, email: string): Promise<AppUser | undefined> {
    return queryOne<AppUser>("SELECT * FROM users WHERE academy_id = $1 AND lower(email) = lower($2)", [academyId, email]);
  },
  async countByAcademy(academyId: string, role: Role): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE academy_id = $1 AND role = $2", [academyId, role]))?.n ?? 0;
  },
  async listByAcademy(academyId: string, role?: Role): Promise<AppUser[]> {
    if (role) {
      return queryAll<AppUser>("SELECT * FROM users WHERE academy_id = $1 AND role = $2 ORDER BY created_at DESC", [academyId, role]);
    }
    return queryAll<AppUser>("SELECT * FROM users WHERE academy_id = $1 ORDER BY created_at DESC", [academyId]);
  },
  async create(input: {
    academy_id: string | null;
    role: Role;
    name: string;
    email: string;
    password_hash: string;
    // Only ever true for seeded demo users (lib/seed.ts), which have no
    // real inbox to click a link from. Every real account — signup,
    // self-registration, or an admin adding someone — is created
    // unverified and must go through the emailed link.
    email_verified?: boolean;
    // True only for a learner who registered themselves (lib/actions/register.ts): held back until the email is verified.
    self_registered?: boolean;
  }): Promise<AppUser> {
    const id = newId();
    await exec(
      `INSERT INTO users (id, academy_id, role, name, email, password_hash, email_verified_at, created_at, self_registered) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, input.academy_id, input.role, input.name, input.email, input.password_hash, input.email_verified ? nowIso() : null, nowIso(), input.self_registered ? 1 : 0]
    );
    return (await Users.byId(id))!;
  },
  /** The person's own name and sign-in email (the email has been proved by an emailed code before this is called). */
  async updateProfile(id: string, name: string, email: string): Promise<void> {
    await exec("UPDATE users SET name = $1, email = $2, email_verified_at = COALESCE(email_verified_at, $3) WHERE id = $4", [name, email, nowIso(), id]);
  },
  async setActive(id: string, active: boolean): Promise<void> {
    await exec("UPDATE users SET is_active = $1 WHERE id = $2", [active ? 1 : 0, id]);
  },
  async setPassword(id: string, password_hash: string): Promise<void> {
    await exec("UPDATE users SET password_hash = $1 WHERE id = $2", [password_hash, id]);
  },
  // Idempotent — safe to call even if the account is already verified
  // (e.g. a "forgot password" link clicked after the account was already
  // verified some other way).
  async markEmailVerified(id: string): Promise<void> {
    await exec("UPDATE users SET email_verified_at = COALESCE(email_verified_at, $1) WHERE id = $2", [nowIso(), id]);
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM users WHERE id = $1", [id]);
  },
  /**
   * Removes a learner together with everything that is theirs: enrolments, progress, quiz/SCORM/assignment/poll records, certificates,
   * payments, forum posts and avatar-tutor conversations. (The plain delete is refused by the database as soon as a learner has any
   * of these, which is why "Remove" used to end in an error page.) All of it happens together or not at all. Returns the stored files
   * (certificate PDFs) the caller should delete.
   */
  async removeLearner(id: string): Promise<string[]> {
    const certs = await queryAll<{ pdf_path: string }>("SELECT pdf_path FROM certificates WHERE learner_id = $1", [id]);
    const byLearner = ["assignment_submissions", "certificates", "choice_responses", "lesson_progress", "payments", "quiz_attempts", "scorm_attempts", "enrollments"];
    await withTransaction(async (run) => {
      await run("DELETE FROM forum_posts WHERE author_id = $1", [id]);
      for (const table of byLearner) await run(`DELETE FROM ${table} WHERE learner_id = $1`, [id]);
      await run("DELETE FROM avatar_live WHERE user_id = $1", [id]);
      await run("DELETE FROM avatar_jobs WHERE user_id = $1", [id]);
      await run("DELETE FROM users WHERE id = $1 AND role = 'LEARNER'", [id]);
    });
    return certs.map((c) => c.pdf_path).filter(Boolean);
  },
  /**
   * Removes an academy admin or instructor. What they created or answered for (courses, modules, quizzes, integrations, AI drafts, grading,
   * forum posts) is handed to `heirId` first, because those records must always name an existing user and the delete would otherwise be refused.
   * All of it happens together or not at all.
   */
  async removeWithHandover(id: string, heirId: string): Promise<void> {
    const handOver: [string, string][] = [
      ["courses", "created_by"], ["modules", "created_by"], ["quizzes", "created_by"], ["academy_integrations", "connected_by"],
      ["ai_drafts", "requested_by"], ["assignment_submissions", "graded_by"], ["forum_posts", "author_id"], ["ai_build_jobs", "created_by"],
    ];
    await withTransaction(async (run) => {
      for (const [table, col] of handOver) await run(`UPDATE ${table} SET ${col} = $1 WHERE ${col} = $2`, [heirId, id]);
      await run("DELETE FROM users WHERE id = $1", [id]);
    });
  },
};

export interface PasswordResetToken {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export const PasswordResetTokens = {
  async create(userId: string, tokenHash: string, expiresAt: string): Promise<PasswordResetToken> {
    const id = newId();
    await exec(
      "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)",
      [id, userId, tokenHash, expiresAt, nowIso()]
    );
    return (await queryOne<PasswordResetToken>("SELECT * FROM password_reset_tokens WHERE id = $1", [id]))!;
  },
  async byTokenHash(tokenHash: string): Promise<PasswordResetToken | undefined> {
    return queryOne<PasswordResetToken>("SELECT * FROM password_reset_tokens WHERE token_hash = $1", [tokenHash]);
  },
  async markUsed(id: string): Promise<void> {
    await exec("UPDATE password_reset_tokens SET used_at = $1 WHERE id = $2", [nowIso(), id]);
  },
  // Called when a new reset is requested, so an old unused link from an
  // earlier request can't still be used to reset the password after a
  // newer one was issued.
  async invalidateAllForUser(userId: string): Promise<void> {
    await exec("UPDATE password_reset_tokens SET used_at = $1 WHERE user_id = $2 AND used_at IS NULL", [nowIso(), userId]);
  },
};

export interface EmailVerificationToken {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export const EmailVerificationTokens = {
  async create(userId: string, tokenHash: string, expiresAt: string): Promise<EmailVerificationToken> {
    const id = newId();
    await exec(
      "INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)",
      [id, userId, tokenHash, expiresAt, nowIso()]
    );
    return (await queryOne<EmailVerificationToken>("SELECT * FROM email_verification_tokens WHERE id = $1", [id]))!;
  },
  async byTokenHash(tokenHash: string): Promise<EmailVerificationToken | undefined> {
    return queryOne<EmailVerificationToken>("SELECT * FROM email_verification_tokens WHERE token_hash = $1", [tokenHash]);
  },
  async markUsed(id: string): Promise<void> {
    await exec("UPDATE email_verification_tokens SET used_at = $1 WHERE id = $2", [nowIso(), id]);
  },
  // Called whenever a new verification link is issued, so an old unused
  // link from an earlier request can't still be used later.
  async invalidateAllForUser(userId: string): Promise<void> {
    await exec("UPDATE email_verification_tokens SET used_at = $1 WHERE user_id = $2 AND used_at IS NULL", [nowIso(), userId]);
  },
};

export const SuperAdmins = {
  async byEmail(email: string) {
    return queryOne<{ id: string; name: string; email: string; password_hash: string }>(
      "SELECT * FROM super_admins WHERE lower(email) = lower($1)",
      [email]
    );
  },
  async byId(id: string) {
    return queryOne<{ id: string; name: string; email: string; password_hash: string }>(
      "SELECT * FROM super_admins WHERE id = $1",
      [id]
    );
  },
  async all() {
    return queryAll<{ id: string; name: string; email: string }>("SELECT id, name, email FROM super_admins ORDER BY created_at");
  },
  async setPassword(id: string, password_hash: string): Promise<void> {
    await exec("UPDATE super_admins SET password_hash = $1 WHERE id = $2", [password_hash, id]);
  },
  async create(input: { name: string; email: string; password_hash: string }) {
    const id = newId();
    await exec(`INSERT INTO super_admins (id, name, email, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)`, [
      id,
      input.name,
      input.email,
      input.password_hash,
      nowIso(),
    ]);
    return (await SuperAdmins.byId(id))!;
  },
};

// ---------- Courses ----------
export const Courses = {
  async byId(id: string): Promise<Course | undefined> {
    return queryOne<Course>("SELECT * FROM courses WHERE id = $1", [id]);
  },
  /** Several courses in ONE query, keyed by id (avoids one query per row). */
  async byIds(ids: string[]): Promise<Map<string, Course>> {
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) return new Map();
    const rows = await queryAll<Course>("SELECT * FROM courses WHERE id = ANY($1)", [unique]);
    return new Map(rows.map((c) => [c.id, c]));
  },
  async countByAcademy(academyId: string): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM courses WHERE academy_id = $1", [academyId]))?.n ?? 0;
  },
  async listByAcademy(academyId: string, publishedOnly = false): Promise<Course[]> {
    const sql = publishedOnly
      ? "SELECT * FROM courses WHERE academy_id = $1 AND is_published = 1 ORDER BY sort_order ASC, created_at DESC, id"
      : "SELECT * FROM courses WHERE academy_id = $1 ORDER BY sort_order ASC, created_at DESC, id";
    return queryAll<Course>(sql, [academyId]);
  },
  async create(input: {
    academy_id: string;
    created_by: string;
    title: string;
    description: string;
    category: string;
    price_pence: number;
    payment_url?: string | null;
    cover_emoji: string;
    course_type?: CourseType;
    level?: CourseLevel;
    study_hours?: number;
  }): Promise<Course> {
    const id = newId();
    const now = nowIso();
    await exec(
      // A new course goes to the top of its academy's list (sort_order one below the current first), as new courses always have.
      `INSERT INTO courses (id, academy_id, created_by, title, description, category, price_pence, payment_url, cover_emoji, course_type, level, study_hours, created_at, updated_at, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, (SELECT COALESCE(MIN(sort_order), 1) - 1 FROM courses WHERE academy_id = $2))`,
      [
        id, input.academy_id, input.created_by, input.title, input.description, input.category, input.price_pence, input.payment_url ?? null, input.cover_emoji,
        normalizeCourseType(input.course_type), normalizeLevel(input.level), normalizeHours(input.study_hours ?? 0), now, now,
      ]
    );
    return (await Courses.byId(id))!;
  },
  /** Saves a new order for the academy's courses: `ids` in the order they should appear (only the academy's own courses are touched). */
  async setOrder(academyId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await exec(
      `UPDATE courses c SET sort_order = o.pos::int
         FROM unnest($2::text[]) WITH ORDINALITY AS o(id, pos)
        WHERE c.id = o.id AND c.academy_id = $1`,
      [academyId, ids]
    );
  },
  async update(
    id: string,
    patch: Partial<{ title: string; description: string; category: string; price_pence: number; payment_url: string | null; is_published: boolean; cover_emoji: string; course_type: CourseType; level: CourseLevel; study_hours: number }>
  ): Promise<Course | undefined> {
    const current = await Courses.byId(id);
    if (!current) return undefined;
    const title = patch.title ?? current.title;
    const description = patch.description ?? current.description;
    const category = patch.category ?? current.category;
    const price_pence = patch.price_pence ?? current.price_pence;
    const payment_url = patch.payment_url !== undefined ? patch.payment_url : current.payment_url;
    const is_published = patch.is_published !== undefined ? (patch.is_published ? 1 : 0) : current.is_published;
    const cover_emoji = patch.cover_emoji ?? current.cover_emoji;
    const course_type = patch.course_type !== undefined ? normalizeCourseType(patch.course_type) : current.course_type;
    const level = patch.level !== undefined ? normalizeLevel(patch.level) : current.level;
    const study_hours = patch.study_hours !== undefined ? normalizeHours(patch.study_hours) : current.study_hours;
    await exec(
      `UPDATE courses SET title=$1, description=$2, category=$3, price_pence=$4, is_published=$5, cover_emoji=$6, course_type=$7, level=$8, study_hours=$9, updated_at=$10, payment_url=$12 WHERE id=$11`,
      [title, description, category, price_pence, is_published, cover_emoji, course_type, level, study_hours, nowIso(), id, payment_url]
    );
    return Courses.byId(id);
  },
  /** Sets the course's cover image (storage key, or null to clear) and its free-text time estimate. */
  async setCoverDetails(id: string, patch: { cover_image_path?: string | null; estimated_time?: string }): Promise<void> {
    const current = await Courses.byId(id);
    if (!current) return;
    await exec("UPDATE courses SET cover_image_path = $1, estimated_time = $2, updated_at = $3 WHERE id = $4", [
      patch.cover_image_path === undefined ? current.cover_image_path : patch.cover_image_path,
      patch.estimated_time ?? current.estimated_time,
      nowIso(),
      id,
    ]);
  },
  async setCertificationEnabled(id: string, enabled: boolean): Promise<void> {
    await exec("UPDATE courses SET certification_enabled = $1, updated_at = $2 WHERE id = $3", [enabled ? 1 : 0, nowIso(), id]);
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM courses WHERE id = $1", [id]);
  },
};

// ---------- Modules ----------
export const Modules = {
  async byId(id: string): Promise<ModuleRow | undefined> {
    return queryOne<ModuleRow>("SELECT * FROM modules WHERE id = $1", [id]);
  },
  async setImage(id: string, path: string | null): Promise<void> {
    await exec("UPDATE modules SET image_path = $1, updated_at = $2 WHERE id = $3", [path, nowIso(), id]);
  },
  /** True when the module is part of a published course of a published academy (so its picture may be shown publicly). */
  async isPubliclyVisible(id: string): Promise<boolean> {
    const row = await queryOne<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM course_modules cm
         JOIN courses c ON c.id = cm.course_id
         JOIN academies a ON a.id = c.academy_id
        WHERE cm.module_id = $1 AND c.is_published = 1 AND a.is_published = 1 AND a.is_deleted = 0`,
      [id]
    );
    return (row?.n ?? 0) > 0;
  },
  async listByAcademy(academyId: string): Promise<ModuleRow[]> {
    return queryAll<ModuleRow>("SELECT * FROM modules WHERE academy_id = $1 AND parent_module_id IS NULL ORDER BY created_at DESC", [academyId]);
  },
  /** How many modules a course has (one tiny query instead of loading every module). */
  async countByCourse(courseId: string): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM course_modules WHERE course_id = $1", [courseId]))?.n ?? 0;
  },
  /** Light list for the "assign an existing module" menu: only id/title/type, newest first, capped. */
  async pickerForCourse(academyId: string, courseId: string, limit = 500): Promise<{ id: string; title: string; content_type: ModuleContentType }[]> {
    return queryAll<{ id: string; title: string; content_type: ModuleContentType }>(
      `SELECT m.id, m.title, m.content_type FROM modules m
        WHERE m.academy_id = $1 AND m.parent_module_id IS NULL AND NOT EXISTS (SELECT 1 FROM course_modules cm WHERE cm.module_id = m.id AND cm.course_id = $2)
        ORDER BY m.created_at DESC LIMIT $3`,
      [academyId, courseId, limit]
    );
  },
  async listByCourse(courseId: string): Promise<(ModuleRow & { order_index: number; course_module_id: string })[]> {
    return queryAll<ModuleRow & { order_index: number; course_module_id: string }>(
      `SELECT m.*, cm.order_index as order_index, cm.id as course_module_id
       FROM modules m JOIN course_modules cm ON cm.module_id = m.id
       WHERE cm.course_id = $1 ORDER BY cm.order_index ASC, m.created_at ASC, m.id`,
      [courseId]
    );
  },
  /** Module titles (in course order) for many courses at once — used by the public homepage's course cards. */
  async outlineByCourses(courseIds: string[]): Promise<Record<string, { id: string; title: string; content_type: ModuleContentType }[]>> {
    const out: Record<string, { id: string; title: string; content_type: ModuleContentType }[]> = {};
    if (courseIds.length === 0) return out;
    const rows = await queryAll<{ course_id: string; id: string; title: string; content_type: ModuleContentType }>(
      `SELECT cm.course_id, m.id, m.title, m.content_type
         FROM course_modules cm JOIN modules m ON m.id = cm.module_id
        WHERE cm.course_id = ANY($1::text[]) ORDER BY cm.course_id, cm.order_index ASC`,
      [courseIds]
    );
    for (const r of rows) (out[r.course_id] ||= []).push({ id: r.id, title: r.title, content_type: r.content_type });
    return out;
  },
  /** Number of modules and total study minutes per course, for the course cards. */
  async statsByCourses(courseIds: string[]): Promise<Record<string, { count: number; minutes: number }>> {
    const out: Record<string, { count: number; minutes: number }> = {};
    if (courseIds.length === 0) return out;
    const rows = await queryAll<{ course_id: string; n: number; mins: number }>(
      `SELECT cm.course_id, COUNT(*)::int AS n, COALESCE(SUM(CASE
           WHEN m.content_type = 'SECTIONS' AND EXISTS (SELECT 1 FROM modules ch WHERE ch.parent_module_id = m.id)
             THEN (SELECT SUM(CASE WHEN ch.study_minutes > 0 THEN ch.study_minutes ELSE ${DEFAULT_MODULE_MINUTES} END) FROM modules ch WHERE ch.parent_module_id = m.id)
           WHEN m.study_minutes > 0 THEN m.study_minutes ELSE ${DEFAULT_MODULE_MINUTES} END), 0)::int AS mins
         FROM course_modules cm JOIN modules m ON m.id = cm.module_id
        WHERE cm.course_id = ANY($1::text[]) GROUP BY cm.course_id`,
      [courseIds]
    );
    for (const r of rows) out[r.course_id] = { count: r.n, minutes: r.mins };
    return out;
  },
  /** Sets a module's expected study time in minutes (0 = not set). */
  async setStudyMinutes(id: string, minutes: number): Promise<void> {
    const m = Math.max(0, Math.min(6000, Math.round(Number.isFinite(minutes) ? minutes : 0)));
    await exec("UPDATE modules SET study_minutes = $1, updated_at = $2 WHERE id = $3", [m, nowIso(), id]);
  },
  async create(input: {
    academy_id: string;
    created_by: string;
    title: string;
    description: string;
    content_type: ModuleContentType;
    content_text?: string | null;
    content_url?: string | null;
    file_path?: string | null;
    file_name?: string | null;
    file_mime?: string | null;
    file_size?: number | null;
    live_provider?: "zoom" | "microsoft" | null;
    live_meeting_id?: string | null;
    live_join_url?: string | null;
    live_start_url?: string | null;
    live_start_time?: string | null;
    live_duration_minutes?: number | null;
    live_password?: string | null;
    config_json?: string | null;
    parent_module_id?: string | null;
    section_id?: string | null;
    item_order?: number;
  }): Promise<ModuleRow> {
    const id = newId();
    const now = nowIso();
    await exec(
      `INSERT INTO modules (id, academy_id, created_by, title, description, content_type, content_text, content_url, file_path, file_name, file_mime, file_size, live_provider, live_meeting_id, live_join_url, live_start_url, live_start_time, live_duration_minutes, live_password, config_json, parent_module_id, section_id, item_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)`,
      [
        id,
        input.academy_id,
        input.created_by,
        input.title,
        input.description,
        input.content_type,
        input.content_text ?? null,
        input.content_url ?? null,
        input.file_path ?? null,
        input.file_name ?? null,
        input.file_mime ?? null,
        input.file_size ?? null,
        input.live_provider ?? null,
        input.live_meeting_id ?? null,
        input.live_join_url ?? null,
        input.live_start_url ?? null,
        input.live_start_time ?? null,
        input.live_duration_minutes ?? null,
        input.live_password ?? null,
        input.config_json ?? null,
        input.parent_module_id ?? null,
        input.section_id ?? null,
        input.item_order ?? 0,
        now,
        now,
      ]
    );
    return (await Modules.byId(id))!;
  },
  async update(
    id: string,
    patch: Partial<{
      title: string;
      description: string;
      content_text: string | null;
      content_url: string | null;
      file_path: string | null;
      file_name: string | null;
      file_mime: string | null;
      file_size: number | null;
      live_provider: "zoom" | "microsoft" | null;
      live_join_url: string | null;
      live_start_time: string | null;
      live_duration_minutes: number | null;
      live_password: string | null;
      config_json: string | null;
    }>
  ): Promise<ModuleRow | undefined> {
    const current = await Modules.byId(id);
    if (!current) return undefined;
    const title = patch.title ?? current.title;
    const description = patch.description ?? current.description;
    const content_text = patch.content_text !== undefined ? patch.content_text : current.content_text;
    const content_url = patch.content_url !== undefined ? patch.content_url : current.content_url;
    const file_path = patch.file_path !== undefined ? patch.file_path : current.file_path;
    const file_name = patch.file_name !== undefined ? patch.file_name : current.file_name;
    const file_mime = patch.file_mime !== undefined ? patch.file_mime : current.file_mime;
    const file_size = patch.file_size !== undefined ? patch.file_size : current.file_size;
    const live_provider = patch.live_provider !== undefined ? patch.live_provider : current.live_provider;
    const live_join_url = patch.live_join_url !== undefined ? patch.live_join_url : current.live_join_url;
    const live_start_time = patch.live_start_time !== undefined ? patch.live_start_time : current.live_start_time;
    const live_duration_minutes =
      patch.live_duration_minutes !== undefined ? patch.live_duration_minutes : current.live_duration_minutes;
    const live_password = patch.live_password !== undefined ? patch.live_password : current.live_password;
    const config_json = patch.config_json !== undefined ? patch.config_json : current.config_json;
    await exec(
      `UPDATE modules SET title=$1, description=$2, content_text=$3, content_url=$4, file_path=$5, file_name=$6, file_mime=$7, file_size=$8, live_provider=$9, live_join_url=$10, live_start_time=$11, live_duration_minutes=$12, live_password=$13, config_json=$14, updated_at=$15 WHERE id=$16`,
      [
        title,
        description,
        content_text,
        content_url,
        file_path,
        file_name,
        file_mime,
        file_size,
        live_provider,
        live_join_url,
        live_start_time,
        live_duration_minutes,
        live_password,
        config_json,
        nowIso(),
        id,
      ]
    );
    return Modules.byId(id);
  },
  // setLiveMeeting() was removed — it existed only to save the meeting
  // details returned by the old OAuth-based Zoom/Microsoft API calls
  // (live_meeting_id, live_start_url as a "start as host" link). Now that
  // admins/instructors just paste their own meeting link, Modules.create()
  // is the only place live_* fields get written.
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM modules WHERE id = $1", [id]);
  },
  async assignToCourse(courseId: string, moduleId: string, orderIndex: number): Promise<void> {
    const id = newId();
    await exec(
      `INSERT INTO course_modules (id, course_id, module_id, order_index) VALUES ($1, $2, $3, $4)
       ON CONFLICT (course_id, module_id) DO NOTHING`,
      [id, courseId, moduleId, orderIndex]
    );
  },
  /** Saves a new order for a course's modules: `moduleIds` in the order they should appear. */
  async setCourseOrder(courseId: string, moduleIds: string[]): Promise<void> {
    if (moduleIds.length === 0) return;
    await exec(
      `UPDATE course_modules cm SET order_index = o.pos::int
         FROM unnest($2::text[]) WITH ORDINALITY AS o(id, pos)
        WHERE cm.module_id = o.id AND cm.course_id = $1`,
      [courseId, moduleIds]
    );
  },
  async unassignFromCourse(courseId: string, moduleId: string): Promise<void> {
    await exec("DELETE FROM course_modules WHERE course_id = $1 AND module_id = $2", [courseId, moduleId]);
  },
};

/** Activities and resources inside the sections of a SECTIONS module. */
export const ModuleItems = {
  async listByParent(parentId: string): Promise<ModuleRow[]> {
    return queryAll<ModuleRow>("SELECT * FROM modules WHERE parent_module_id = $1 ORDER BY item_order ASC, created_at ASC", [parentId]);
  },
  async countByParent(parentId: string): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM modules WHERE parent_module_id = $1", [parentId]))?.n ?? 0;
  },
  async countBySection(sectionId: string): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM modules WHERE section_id = $1", [sectionId]))?.n ?? 0;
  },
  /** Item counts for many SECTIONS modules at once (the library cards). */
  async countsByParents(parentIds: string[]): Promise<Record<string, { sections: number; items: number }>> {
    const out: Record<string, { sections: number; items: number }> = {};
    if (parentIds.length === 0) return out;
    const rows = await queryAll<{ id: string; sections: number; items: number }>(
      `SELECT m.id,
              (SELECT count(*)::int FROM module_sections s WHERE s.module_id = m.id) AS sections,
              (SELECT count(*)::int FROM modules c WHERE c.parent_module_id = m.id) AS items
         FROM modules m WHERE m.id = ANY($1::text[])`,
      [parentIds]
    );
    for (const r of rows) out[r.id] = { sections: r.sections, items: r.items };
    return out;
  },
  /** Moves an item one place up or down inside its section (items keep a dense 0..n order). */
  async move(itemId: string, direction: "up" | "down"): Promise<void> {
    const it = await Modules.byId(itemId);
    if (!it || !it.section_id) return;
    const siblings = await queryAll<{ id: string }>("SELECT id FROM modules WHERE section_id = $1 ORDER BY item_order ASC, created_at ASC", [it.section_id]);
    const i = siblings.findIndex((s) => s.id === itemId);
    const k = direction === "up" ? i - 1 : i + 1;
    if (i < 0 || k < 0 || k >= siblings.length) return;
    [siblings[i], siblings[k]] = [siblings[k], siblings[i]];
    for (let n = 0; n < siblings.length; n++) await exec("UPDATE modules SET item_order = $1 WHERE id = $2", [n, siblings[n].id]);
  },
  /** Puts a freshly created module at the end of a section (it then belongs to that section's module, not to a course). */
  async place(moduleId: string, parentId: string, sectionId: string): Promise<void> {
    const next = await countAfter(sectionId);
    await exec("UPDATE modules SET parent_module_id = $1, section_id = $2, item_order = $3 WHERE id = $4", [parentId, sectionId, next, moduleId]);
  },
  /** Moves an item to the end of another section of the same module. */
  async moveToSection(itemId: string, sectionId: string): Promise<void> {
    const next = await countAfter(sectionId);
    await exec("UPDATE modules SET section_id = $1, item_order = $2 WHERE id = $3", [sectionId, next, itemId]);
  },
};

async function countAfter(sectionId: string): Promise<number> {
  return (await queryOne<{ n: number }>("SELECT COALESCE(MAX(item_order), -1)::int + 1 AS n FROM modules WHERE section_id = $1", [sectionId]))?.n ?? 0;
}

export interface ModuleSection {
  id: string;
  module_id: string;
  title: string;
  order_index: number;
  created_at: string;
}

/** The three sections every new "Module with sections" starts with. Staff can rename, remove or add to them. */
export const DEFAULT_SECTION_TITLES = ["Training Session", "Activities", "Further Learning & Resources"] as const;

export const ModuleSections = {
  async byId(id: string): Promise<ModuleSection | undefined> {
    return queryOne<ModuleSection>("SELECT * FROM module_sections WHERE id = $1", [id]);
  },
  async listByModule(moduleId: string): Promise<ModuleSection[]> {
    return queryAll<ModuleSection>("SELECT * FROM module_sections WHERE module_id = $1 ORDER BY order_index ASC, created_at ASC", [moduleId]);
  },
  async create(moduleId: string, title: string): Promise<ModuleSection> {
    const id = newId();
    const next = (await queryOne<{ n: number }>("SELECT COALESCE(MAX(order_index), -1)::int + 1 AS n FROM module_sections WHERE module_id = $1", [moduleId]))?.n ?? 0;
    await exec("INSERT INTO module_sections (id, module_id, title, order_index, created_at) VALUES ($1, $2, $3, $4, $5)", [id, moduleId, title, next, nowIso()]);
    return (await ModuleSections.byId(id))!;
  },
  /** The three default sections, in order. */
  async createDefaults(moduleId: string): Promise<void> {
    for (const t of DEFAULT_SECTION_TITLES) await ModuleSections.create(moduleId, t);
  },
  async rename(id: string, title: string): Promise<void> {
    await exec("UPDATE module_sections SET title = $1 WHERE id = $2", [title, id]);
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM module_sections WHERE id = $1", [id]);
  },
  async move(id: string, direction: "up" | "down"): Promise<void> {
    const s = await ModuleSections.byId(id);
    if (!s) return;
    const all = await ModuleSections.listByModule(s.module_id);
    const i = all.findIndex((x) => x.id === id);
    const k = direction === "up" ? i - 1 : i + 1;
    if (i < 0 || k < 0 || k >= all.length) return;
    [all[i], all[k]] = [all[k], all[i]];
    for (let n = 0; n < all.length; n++) await exec("UPDATE module_sections SET order_index = $1 WHERE id = $2", [n, all[n].id]);
  },
  /** Next free position at the end of a section (for a newly added item). */
  async nextItemOrder(sectionId: string): Promise<number> {
    return countAfter(sectionId);
  },
};

// ---------- Course & Module Instructor Assignments ----------
// Organisational assignment only — every instructor in an academy already
// has full access to all of that academy's courses/modules. These tables
// record who is *designated* as teaching a course or owning a module, for
// visibility/reporting, without changing access control.
export const CourseInstructors = {
  async listByCourse(courseId: string): Promise<AppUser[]> {
    return queryAll<AppUser>(
      `SELECT u.* FROM users u JOIN course_instructors ci ON ci.instructor_id = u.id
       WHERE ci.course_id = $1 ORDER BY u.name`,
      [courseId]
    );
  },
  async listByInstructor(instructorId: string): Promise<{ course_id: string }[]> {
    return queryAll<{ course_id: string }>("SELECT course_id FROM course_instructors WHERE instructor_id = $1", [instructorId]);
  },
  /** Course ids taught, for many instructors in one query. */
  async courseIdsByInstructors(instructorIds: string[]): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (instructorIds.length === 0) return out;
    const rows = await queryAll<{ instructor_id: string; course_id: string }>("SELECT instructor_id, course_id FROM course_instructors WHERE instructor_id = ANY($1)", [instructorIds]);
    for (const r of rows) (out.get(r.instructor_id) ?? out.set(r.instructor_id, new Set()).get(r.instructor_id)!).add(r.course_id);
    return out;
  },
  async assign(courseId: string, instructorId: string): Promise<void> {
    const id = newId();
    await exec(
      `INSERT INTO course_instructors (id, course_id, instructor_id, assigned_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (course_id, instructor_id) DO NOTHING`,
      [id, courseId, instructorId, nowIso()]
    );
  },
  async unassign(courseId: string, instructorId: string): Promise<void> {
    await exec("DELETE FROM course_instructors WHERE course_id = $1 AND instructor_id = $2", [courseId, instructorId]);
  },
};

export const ModuleInstructors = {
  async listByModule(moduleId: string): Promise<AppUser[]> {
    return queryAll<AppUser>(
      `SELECT u.* FROM users u JOIN module_instructors mi ON mi.instructor_id = u.id
       WHERE mi.module_id = $1 ORDER BY u.name`,
      [moduleId]
    );
  },
  /** Assigned instructors for many modules in one query, grouped by module id. */
  async listByModules(moduleIds: string[]): Promise<Map<string, AppUser[]>> {
    const out = new Map<string, AppUser[]>();
    if (moduleIds.length === 0) return out;
    const rows = await queryAll<AppUser & { module_id: string }>(
      `SELECT u.*, mi.module_id FROM users u JOIN module_instructors mi ON mi.instructor_id = u.id
       WHERE mi.module_id = ANY($1) ORDER BY u.name`,
      [moduleIds]
    );
    for (const r of rows) out.set(r.module_id, [...(out.get(r.module_id) ?? []), r]);
    return out;
  },
  async assign(moduleId: string, instructorId: string): Promise<void> {
    const id = newId();
    await exec(
      `INSERT INTO module_instructors (id, module_id, instructor_id, assigned_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (module_id, instructor_id) DO NOTHING`,
      [id, moduleId, instructorId, nowIso()]
    );
  },
  async unassign(moduleId: string, instructorId: string): Promise<void> {
    await exec("DELETE FROM module_instructors WHERE module_id = $1 AND instructor_id = $2", [moduleId, instructorId]);
  },
};

// ---------- Enrollments ----------
export const Enrollments = {
  async byId(id: string): Promise<Enrollment | undefined> {
    return queryOne<Enrollment>("SELECT * FROM enrollments WHERE id = $1", [id]);
  },
  async byCourseAndLearner(courseId: string, learnerId: string): Promise<Enrollment | undefined> {
    return queryOne<Enrollment>("SELECT * FROM enrollments WHERE course_id = $1 AND learner_id = $2", [courseId, learnerId]);
  },
  async listByLearner(learnerId: string): Promise<Enrollment[]> {
    return queryAll<Enrollment>("SELECT * FROM enrollments WHERE learner_id = $1 ORDER BY enrolled_at DESC", [learnerId]);
  },
  async listByCourse(courseId: string): Promise<Enrollment[]> {
    return queryAll<Enrollment>("SELECT * FROM enrollments WHERE course_id = $1 ORDER BY enrolled_at DESC", [courseId]);
  },
  /** Course ids each learner of an academy is enrolled in, in one query. */
  async courseIdsByLearner(academyId: string): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    const rows = await queryAll<{ learner_id: string; course_id: string }>("SELECT learner_id, course_id FROM enrollments WHERE academy_id = $1", [academyId]);
    for (const r of rows) (out.get(r.learner_id) ?? out.set(r.learner_id, new Set()).get(r.learner_id)!).add(r.course_id);
    return out;
  },
  async create(input: {
    academy_id: string;
    course_id: string;
    learner_id: string;
    payment_status: "unpaid" | "paid" | "free";
  }): Promise<Enrollment> {
    const id = newId();
    await exec(
      `INSERT INTO enrollments (id, academy_id, course_id, learner_id, payment_status, enrolled_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, input.academy_id, input.course_id, input.learner_id, input.payment_status, nowIso()]
    );
    return (await Enrollments.byId(id))!;
  },
  async markPaid(id: string): Promise<void> {
    await exec("UPDATE enrollments SET payment_status = 'paid' WHERE id = $1", [id]);
  },
  async setProgress(id: string, pct: number): Promise<void> {
    await exec("UPDATE enrollments SET progress_pct = $1 WHERE id = $2", [pct, id]);
  },
};

export const ModuleCompletions = {
  async isComplete(enrollmentId: string, moduleId: string): Promise<boolean> {
    return !!(await queryOne("SELECT id FROM module_completions WHERE enrollment_id = $1 AND module_id = $2", [enrollmentId, moduleId]));
  },
  async listByEnrollment(enrollmentId: string): Promise<string[]> {
    const rows = await queryAll<{ module_id: string }>("SELECT module_id FROM module_completions WHERE enrollment_id = $1", [enrollmentId]);
    return rows.map((r) => r.module_id);
  },
  async complete(enrollmentId: string, moduleId: string): Promise<void> {
    const id = newId();
    await exec(
      `INSERT INTO module_completions (id, enrollment_id, module_id, completed_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (enrollment_id, module_id) DO NOTHING`,
      [id, enrollmentId, moduleId, nowIso()]
    );
  },
};

// ---------- Payments ----------
export interface Payment {
  id: string;
  academy_id: string;
  learner_id: string;
  course_id: string | null;
  amount_pence: number;
  currency: string;
  status: string;
  provider: string;
  card_last4: string | null;
  created_at: string;
}

export const Payments = {
  async create(input: {
    academy_id: string;
    learner_id: string;
    course_id: string | null;
    amount_pence: number;
    card_last4: string;
  }): Promise<Payment | undefined> {
    const id = newId();
    await exec(
      `INSERT INTO payments (id, academy_id, learner_id, course_id, amount_pence, card_last4, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, input.academy_id, input.learner_id, input.course_id, input.amount_pence, input.card_last4, nowIso()]
    );
    return queryOne<Payment>("SELECT * FROM payments WHERE id = $1", [id]);
  },
  async listByAcademy(academyId: string): Promise<Payment[]> {
    return queryAll<Payment>("SELECT * FROM payments WHERE academy_id = $1 ORDER BY created_at DESC", [academyId]);
  },
  async listByLearner(learnerId: string): Promise<Payment[]> {
    return queryAll<Payment>("SELECT * FROM payments WHERE learner_id = $1 ORDER BY created_at DESC", [learnerId]);
  },
};

// ---------- Subscription Invoices ----------
export interface SubscriptionInvoice {
  id: string;
  academy_id: string;
  plan_id: string;
  amount_pence: number;
  status: string;
  period_start: string;
  period_end: string;
  // 'simulated' for the legacy fake checkout rows recorded by earlier
  // passes; 'stripe' for rows the webhook created from a real charge.
  provider: string;
  stripe_invoice_id: string | null;
  created_at: string;
}

export const SubscriptionInvoices = {
  async create(input: {
    academy_id: string;
    plan_id: string;
    amount_pence: number;
    provider?: string;
    stripe_invoice_id?: string | null;
    period_start?: string;
    period_end?: string;
  }): Promise<SubscriptionInvoice | undefined> {
    const id = newId();
    const start = input.period_start ?? nowIso();
    const end = input.period_end ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await exec(
      `INSERT INTO subscription_invoices (id, academy_id, plan_id, amount_pence, period_start, period_end, provider, stripe_invoice_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, input.academy_id, input.plan_id, input.amount_pence, start, end, input.provider ?? "simulated", input.stripe_invoice_id ?? null, nowIso()]
    );
    return queryOne<SubscriptionInvoice>("SELECT * FROM subscription_invoices WHERE id = $1", [id]);
  },
  async listByAcademy(academyId: string): Promise<SubscriptionInvoice[]> {
    return queryAll<SubscriptionInvoice>("SELECT * FROM subscription_invoices WHERE academy_id = $1 ORDER BY created_at DESC", [academyId]);
  },
  async byStripeInvoiceId(stripeInvoiceId: string): Promise<SubscriptionInvoice | undefined> {
    return queryOne<SubscriptionInvoice>("SELECT * FROM subscription_invoices WHERE stripe_invoice_id = $1", [stripeInvoiceId]);
  },
  async totalCollected(provider = "stripe"): Promise<number> {
    const row = await queryOne<{ total: string | null }>(
      "SELECT SUM(amount_pence) as total FROM subscription_invoices WHERE provider = $1 AND status = 'paid'",
      [provider]
    );
    return row?.total ? parseInt(row.total, 10) : 0;
  },
};

// Note: the `academy_integrations` and `oauth_states` tables still exist in
// the database schema (see lib/db.ts) but are no longer used — this app
// used to let academies OAuth-connect a Zoom/Microsoft account so it could
// create meetings via their APIs. That's been replaced by academy admins
// and instructors simply pasting their own meeting link when creating a
// LIVE_SESSION module (see lib/actions/modules.ts) — no stored credentials
// or API calls involved. The tables were left in place rather than dropped
// to avoid a destructive migration against production data; they're just
// dead weight now and safe to ignore (or drop in a future migration).

// ---------- Quizzes / assessments ----------
export interface Quiz {
  id: string;
  academy_id: string;
  module_id: string | null;
  course_id: string | null;
  created_by: string;
  title: string;
  description: string;
  pass_threshold_pct: number;
  time_limit_minutes: number | null;
  max_attempts: number | null;
  shuffle_questions: number;
  created_at: string;
  updated_at: string;
}

export type QuestionType = "single_choice" | "multiple_choice" | "true_false" | "short_answer";

export interface QuizQuestion {
  id: string;
  quiz_id: string;
  question_type: QuestionType;
  prompt: string;
  points: number;
  order_index: number;
  short_answer_accepted: string | null;
}

export interface QuizOption {
  id: string;
  question_id: string;
  option_text: string;
  is_correct: number;
  order_index: number;
}

export interface QuizAttempt {
  id: string;
  quiz_id: string;
  learner_id: string;
  enrollment_id: string | null;
  started_at: string;
  submitted_at: string | null;
  score_pct: number | null;
  passed: number;
  answers_json: string;
}

export const Quizzes = {
  async byId(id: string): Promise<Quiz | undefined> {
    return queryOne<Quiz>("SELECT * FROM quizzes WHERE id = $1", [id]);
  },
  async byModule(moduleId: string): Promise<Quiz | undefined> {
    return queryOne<Quiz>("SELECT * FROM quizzes WHERE module_id = $1", [moduleId]);
  },
  async listByCourse(courseId: string): Promise<Quiz[]> {
    return queryAll<Quiz>("SELECT * FROM quizzes WHERE course_id = $1 ORDER BY created_at", [courseId]);
  },
  async listByAcademy(academyId: string): Promise<Quiz[]> {
    return queryAll<Quiz>("SELECT * FROM quizzes WHERE academy_id = $1 ORDER BY created_at DESC", [academyId]);
  },
  async create(input: {
    academy_id: string;
    module_id: string | null;
    course_id: string | null;
    created_by: string;
    title: string;
    description: string;
    pass_threshold_pct: number;
    time_limit_minutes: number | null;
    max_attempts: number | null;
    shuffle_questions: boolean;
  }): Promise<Quiz> {
    const id = newId();
    const now = nowIso();
    await exec(
      `INSERT INTO quizzes (id, academy_id, module_id, course_id, created_by, title, description, pass_threshold_pct, time_limit_minutes, max_attempts, shuffle_questions, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        input.academy_id,
        input.module_id,
        input.course_id,
        input.created_by,
        input.title,
        input.description,
        input.pass_threshold_pct,
        input.time_limit_minutes,
        input.max_attempts,
        input.shuffle_questions ? 1 : 0,
        now,
        now,
      ]
    );
    return (await Quizzes.byId(id))!;
  },
  async update(
    id: string,
    patch: Partial<{
      title: string;
      description: string;
      pass_threshold_pct: number;
      time_limit_minutes: number | null;
      max_attempts: number | null;
      shuffle_questions: boolean;
    }>
  ): Promise<Quiz | undefined> {
    const current = await Quizzes.byId(id);
    if (!current) return undefined;
    await exec(
      `UPDATE quizzes SET title=$1, description=$2, pass_threshold_pct=$3, time_limit_minutes=$4, max_attempts=$5, shuffle_questions=$6, updated_at=$7 WHERE id=$8`,
      [
        patch.title ?? current.title,
        patch.description ?? current.description,
        patch.pass_threshold_pct ?? current.pass_threshold_pct,
        patch.time_limit_minutes !== undefined ? patch.time_limit_minutes : current.time_limit_minutes,
        patch.max_attempts !== undefined ? patch.max_attempts : current.max_attempts,
        patch.shuffle_questions !== undefined ? (patch.shuffle_questions ? 1 : 0) : current.shuffle_questions,
        nowIso(),
        id,
      ]
    );
    return Quizzes.byId(id);
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM quizzes WHERE id = $1", [id]);
  },
};

export const QuizQuestions = {
  async listByQuiz(quizId: string): Promise<QuizQuestion[]> {
    return queryAll<QuizQuestion>("SELECT * FROM quiz_questions WHERE quiz_id = $1 ORDER BY order_index ASC", [quizId]);
  },
  async byId(id: string): Promise<QuizQuestion | undefined> {
    return queryOne<QuizQuestion>("SELECT * FROM quiz_questions WHERE id = $1", [id]);
  },
  async create(input: {
    quiz_id: string;
    question_type: QuestionType;
    prompt: string;
    points: number;
    order_index: number;
    short_answer_accepted?: string[] | null;
  }): Promise<QuizQuestion> {
    const id = newId();
    await exec(
      `INSERT INTO quiz_questions (id, quiz_id, question_type, prompt, points, order_index, short_answer_accepted) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        input.quiz_id,
        input.question_type,
        input.prompt,
        input.points,
        input.order_index,
        input.short_answer_accepted ? JSON.stringify(input.short_answer_accepted) : null,
      ]
    );
    return (await QuizQuestions.byId(id))!;
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM quiz_questions WHERE id = $1", [id]);
  },
};

export const QuizOptions = {
  async listByQuestion(questionId: string): Promise<QuizOption[]> {
    return queryAll<QuizOption>("SELECT * FROM quiz_options WHERE question_id = $1 ORDER BY order_index ASC", [questionId]);
  },
  async listByQuestions(questionIds: string[]): Promise<QuizOption[]> {
    if (questionIds.length === 0) return [];
    return queryAll<QuizOption>(
      `SELECT * FROM quiz_options WHERE question_id = ANY($1::text[]) ORDER BY order_index ASC`,
      [questionIds]
    );
  },
  async create(input: { question_id: string; option_text: string; is_correct: boolean; order_index: number }): Promise<QuizOption> {
    const id = newId();
    await exec(
      `INSERT INTO quiz_options (id, question_id, option_text, is_correct, order_index) VALUES ($1, $2, $3, $4, $5)`,
      [id, input.question_id, input.option_text, input.is_correct ? 1 : 0, input.order_index]
    );
    return (await queryOne<QuizOption>("SELECT * FROM quiz_options WHERE id = $1", [id]))!;
  },
};

export const QuizAttempts = {
  async byId(id: string): Promise<QuizAttempt | undefined> {
    return queryOne<QuizAttempt>("SELECT * FROM quiz_attempts WHERE id = $1", [id]);
  },
  async listByQuizAndLearner(quizId: string, learnerId: string): Promise<QuizAttempt[]> {
    return queryAll<QuizAttempt>(
      "SELECT * FROM quiz_attempts WHERE quiz_id = $1 AND learner_id = $2 ORDER BY started_at DESC",
      [quizId, learnerId]
    );
  },
  async hasPassed(quizId: string, learnerId: string): Promise<boolean> {
    return !!(await queryOne(
      "SELECT id FROM quiz_attempts WHERE quiz_id = $1 AND learner_id = $2 AND passed = 1 LIMIT 1",
      [quizId, learnerId]
    ));
  },
  async start(input: { quiz_id: string; learner_id: string; enrollment_id: string | null }): Promise<QuizAttempt> {
    const id = newId();
    await exec(
      `INSERT INTO quiz_attempts (id, quiz_id, learner_id, enrollment_id, started_at, answers_json) VALUES ($1, $2, $3, $4, $5, '{}')`,
      [id, input.quiz_id, input.learner_id, input.enrollment_id, nowIso()]
    );
    return (await QuizAttempts.byId(id))!;
  },
  async submit(id: string, input: { score_pct: number; passed: boolean; answers_json: string }): Promise<void> {
    await exec(
      `UPDATE quiz_attempts SET submitted_at=$1, score_pct=$2, passed=$3, answers_json=$4 WHERE id=$5`,
      [nowIso(), input.score_pct, input.passed ? 1 : 0, input.answers_json, id]
    );
  },
};

// ---------- SCORM packages ----------
export interface ScormPackage {
  id: string;
  module_id: string;
  academy_id: string;
  version: "1.2" | "2004";
  title: string;
  launch_path: string;
  storage_prefix: string;
  manifest_identifier: string | null;
  uploaded_at: string;
}

export interface ScormAttempt {
  id: string;
  scorm_package_id: string;
  learner_id: string;
  enrollment_id: string | null;
  lesson_status: string | null;
  completion_status: string | null;
  success_status: string | null;
  score_raw: number | null;
  suspend_data: string | null;
  started_at: string;
  updated_at: string;
}

export const ScormPackages = {
  async byId(id: string): Promise<ScormPackage | undefined> {
    return queryOne<ScormPackage>("SELECT * FROM scorm_packages WHERE id = $1", [id]);
  },
  async byModule(moduleId: string): Promise<ScormPackage | undefined> {
    return queryOne<ScormPackage>("SELECT * FROM scorm_packages WHERE module_id = $1", [moduleId]);
  },
  async create(input: {
    module_id: string;
    academy_id: string;
    version: "1.2" | "2004";
    title: string;
    launch_path: string;
    storage_prefix: string;
    manifest_identifier: string | null;
  }): Promise<ScormPackage> {
    const id = newId();
    await exec(
      `INSERT INTO scorm_packages (id, module_id, academy_id, version, title, launch_path, storage_prefix, manifest_identifier, uploaded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, input.module_id, input.academy_id, input.version, input.title, input.launch_path, input.storage_prefix, input.manifest_identifier, nowIso()]
    );
    return (await ScormPackages.byId(id))!;
  },
  async remove(id: string): Promise<void> {
    await exec("DELETE FROM scorm_packages WHERE id = $1", [id]);
  },
};

export const ScormAttempts = {
  async byPackageAndLearner(packageId: string, learnerId: string): Promise<ScormAttempt | undefined> {
    return queryOne<ScormAttempt>("SELECT * FROM scorm_attempts WHERE scorm_package_id = $1 AND learner_id = $2", [
      packageId,
      learnerId,
    ]);
  },
  async upsert(input: {
    scorm_package_id: string;
    learner_id: string;
    enrollment_id: string | null;
    lesson_status?: string | null;
    completion_status?: string | null;
    success_status?: string | null;
    score_raw?: number | null;
    suspend_data?: string | null;
  }): Promise<ScormAttempt> {
    const existing = await ScormAttempts.byPackageAndLearner(input.scorm_package_id, input.learner_id);
    const now = nowIso();
    if (existing) {
      await exec(
        `UPDATE scorm_attempts SET lesson_status=$1, completion_status=$2, success_status=$3, score_raw=$4, suspend_data=$5, updated_at=$6
         WHERE id=$7`,
        [
          input.lesson_status ?? existing.lesson_status,
          input.completion_status ?? existing.completion_status,
          input.success_status ?? existing.success_status,
          input.score_raw ?? existing.score_raw,
          input.suspend_data ?? existing.suspend_data,
          now,
          existing.id,
        ]
      );
      return (await ScormAttempts.byPackageAndLearner(input.scorm_package_id, input.learner_id))!;
    }
    const id = newId();
    await exec(
      `INSERT INTO scorm_attempts (id, scorm_package_id, learner_id, enrollment_id, lesson_status, completion_status, success_status, score_raw, suspend_data, started_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        input.scorm_package_id,
        input.learner_id,
        input.enrollment_id,
        input.lesson_status ?? null,
        input.completion_status ?? null,
        input.success_status ?? null,
        input.score_raw ?? null,
        input.suspend_data ?? null,
        now,
        now,
      ]
    );
    return (await ScormAttempts.byPackageAndLearner(input.scorm_package_id, input.learner_id))!;
  },
  isPassingOrComplete(attempt: ScormAttempt | undefined): boolean {
    if (!attempt) return false;
    // SCORM 1.2: lesson_status of 'completed' or 'passed' counts as done.
    // SCORM 2004: completion_status 'completed' AND (no success requirement,
    // or success_status isn't 'failed') counts as done.
    if (attempt.lesson_status === "completed" || attempt.lesson_status === "passed") return true;
    if (attempt.completion_status === "completed" && attempt.success_status !== "failed") return true;
    return false;
  },
};

// ---------- Certification ----------
export interface Certificate {
  id: string;
  academy_id: string;
  course_id: string;
  learner_id: string;
  enrollment_id: string | null;
  certificate_number: string;
  pdf_path: string;
  issued_at: string;
}

export const Certificates = {
  async byId(id: string): Promise<Certificate | undefined> {
    return queryOne<Certificate>("SELECT * FROM certificates WHERE id = $1", [id]);
  },
  async byCourseAndLearner(courseId: string, learnerId: string): Promise<Certificate | undefined> {
    return queryOne<Certificate>("SELECT * FROM certificates WHERE course_id = $1 AND learner_id = $2", [courseId, learnerId]);
  },
  async byCertificateNumber(certNumber: string): Promise<Certificate | undefined> {
    return queryOne<Certificate>("SELECT * FROM certificates WHERE certificate_number = $1", [certNumber]);
  },
  async listByLearner(learnerId: string): Promise<Certificate[]> {
    return queryAll<Certificate>("SELECT * FROM certificates WHERE learner_id = $1 ORDER BY issued_at DESC", [learnerId]);
  },
  async create(input: {
    academy_id: string;
    course_id: string;
    learner_id: string;
    enrollment_id: string | null;
    certificate_number: string;
    pdf_path: string;
  }): Promise<Certificate> {
    const id = newId();
    await exec(
      `INSERT INTO certificates (id, academy_id, course_id, learner_id, enrollment_id, certificate_number, pdf_path, issued_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (course_id, learner_id) DO NOTHING`,
      [id, input.academy_id, input.course_id, input.learner_id, input.enrollment_id, input.certificate_number, input.pdf_path, nowIso()]
    );
    return (await Certificates.byCourseAndLearner(input.course_id, input.learner_id))!;
  },
};

export const PlatformSettings = {
  async get(key: string, fallback: string): Promise<string> {
    const row = await queryOne<{ value: string }>("SELECT value FROM platform_settings WHERE key = $1", [key]);
    return row ? row.value : fallback;
  },
  async set(key: string, value: string): Promise<void> {
    await exec(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, nowIso()]
    );
  },
  async all(): Promise<Record<string, string>> {
    const rows = await queryAll<{ key: string; value: string }>("SELECT key, value FROM platform_settings");
    const out: Record<string, string> = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  },
};

// ---------- Editable SkillsAcademy.ai home page ----------
export interface MarketingPageRow {
  page_key: string;
  draft_json: string | null;
  published_json: string | null;
  draft_updated_at: string | null;
  draft_updated_by: string | null;
  published_at: string | null;
  published_by: string | null;
}
export interface MarketingVersionRow {
  id: string;
  page_key: string;
  content_json: string;
  published_at: string;
  published_by: string | null;
}
const KEEP_VERSIONS = 20;
export const MarketingPages = {
  async get(key = "home"): Promise<MarketingPageRow | undefined> {
    return queryOne<MarketingPageRow>("SELECT * FROM marketing_pages WHERE page_key = $1", [key]);
  },
  async saveDraft(json: string, userId: string, key = "home"): Promise<void> {
    await exec(
      `INSERT INTO marketing_pages (page_key, draft_json, draft_updated_at, draft_updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (page_key) DO UPDATE SET draft_json = excluded.draft_json, draft_updated_at = excluded.draft_updated_at, draft_updated_by = excluded.draft_updated_by`,
      [key, json, nowIso(), userId]
    );
  },
  /** Makes `json` the live page, remembers it in the history, and clears the draft. */
  async publish(json: string, userId: string, key = "home"): Promise<void> {
    const at = nowIso();
    await withTransaction(async (run) => {
      await run(
        `INSERT INTO marketing_pages (page_key, published_json, published_at, published_by, draft_json) VALUES ($1, $2, $3, $4, NULL)
         ON CONFLICT (page_key) DO UPDATE SET published_json = excluded.published_json, published_at = excluded.published_at, published_by = excluded.published_by, draft_json = NULL, draft_updated_at = NULL, draft_updated_by = NULL`,
        [key, json, at, userId]
      );
      await run("INSERT INTO marketing_page_versions (id, page_key, content_json, published_at, published_by) VALUES ($1, $2, $3, $4, $5)", [newId(), key, json, at, userId]);
      await run(
        `DELETE FROM marketing_page_versions WHERE page_key = $1 AND id NOT IN (SELECT id FROM marketing_page_versions WHERE page_key = $1 ORDER BY published_at DESC LIMIT ${KEEP_VERSIONS})`,
        [key]
      );
    });
  },
  /** Throws the draft away: the editor starts again from what is live. */
  async discardDraft(key = "home"): Promise<void> {
    await exec("UPDATE marketing_pages SET draft_json = NULL, draft_updated_at = NULL, draft_updated_by = NULL WHERE page_key = $1", [key]);
  },
  async versions(key = "home"): Promise<MarketingVersionRow[]> {
    return queryAll<MarketingVersionRow>("SELECT * FROM marketing_page_versions WHERE page_key = $1 ORDER BY published_at DESC", [key]);
  },
  async version(id: string, key = "home"): Promise<MarketingVersionRow | undefined> {
    return queryOne<MarketingVersionRow>("SELECT * FROM marketing_page_versions WHERE id = $1 AND page_key = $2", [id, key]);
  },
};

// ---------- Academy page designer ----------
export interface AcademyPageRow {
  academy_id: string;
  draft_json: string | null;
  published_json: string | null;
  draft_updated_at: string | null;
  draft_updated_by: string | null;
  published_at: string | null;
  published_by: string | null;
}
export interface AcademyPageVersionRow {
  id: string;
  academy_id: string;
  content_json: string;
  published_at: string;
  published_by: string | null;
}
export const AcademyPages = {
  async get(academyId: string): Promise<AcademyPageRow | undefined> {
    return queryOne<AcademyPageRow>("SELECT * FROM academy_pages WHERE academy_id = $1", [academyId]);
  },
  async saveDraft(academyId: string, json: string, userId: string): Promise<void> {
    await exec(
      `INSERT INTO academy_pages (academy_id, draft_json, draft_updated_at, draft_updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (academy_id) DO UPDATE SET draft_json = excluded.draft_json, draft_updated_at = excluded.draft_updated_at, draft_updated_by = excluded.draft_updated_by`,
      [academyId, json, nowIso(), userId]
    );
  },
  /** Makes `json` the live page, remembers it in the history, and clears the draft. */
  async publish(academyId: string, json: string, userId: string): Promise<void> {
    const at = nowIso();
    await withTransaction(async (run) => {
      await run(
        `INSERT INTO academy_pages (academy_id, published_json, published_at, published_by, draft_json) VALUES ($1, $2, $3, $4, NULL)
         ON CONFLICT (academy_id) DO UPDATE SET published_json = excluded.published_json, published_at = excluded.published_at, published_by = excluded.published_by, draft_json = NULL, draft_updated_at = NULL, draft_updated_by = NULL`,
        [academyId, json, at, userId]
      );
      await run("INSERT INTO academy_page_versions (id, academy_id, content_json, published_at, published_by) VALUES ($1, $2, $3, $4, $5)", [newId(), academyId, json, at, userId]);
      await run(
        `DELETE FROM academy_page_versions WHERE academy_id = $1 AND id NOT IN (SELECT id FROM academy_page_versions WHERE academy_id = $1 ORDER BY published_at DESC LIMIT ${KEEP_VERSIONS})`,
        [academyId]
      );
    });
  },
  /** Like publish() but leaves the designer's unpublished draft untouched. */
  async publishKeepingDraft(academyId: string, json: string, userId: string): Promise<void> {
    const at = nowIso();
    await withTransaction(async (run) => {
      await run("UPDATE academy_pages SET published_json = $2, published_at = $3, published_by = $4 WHERE academy_id = $1", [academyId, json, at, userId]);
      await run("INSERT INTO academy_page_versions (id, academy_id, content_json, published_at, published_by) VALUES ($1, $2, $3, $4, $5)", [newId(), academyId, json, at, userId]);
      await run(
        `DELETE FROM academy_page_versions WHERE academy_id = $1 AND id NOT IN (SELECT id FROM academy_page_versions WHERE academy_id = $1 ORDER BY published_at DESC LIMIT ${KEEP_VERSIONS})`,
        [academyId]
      );
    });
  },
  /** Throws the draft away: the designer starts again from what is live. */
  async discardDraft(academyId: string): Promise<void> {
    await exec("UPDATE academy_pages SET draft_json = NULL, draft_updated_at = NULL, draft_updated_by = NULL WHERE academy_id = $1", [academyId]);
  },
  /** Takes the designed page down: the academy shows its original simple page again. History is kept. */
  async unpublish(academyId: string): Promise<void> {
    await exec("UPDATE academy_pages SET published_json = NULL, published_at = NULL, published_by = NULL WHERE academy_id = $1", [academyId]);
  },
  async versions(academyId: string): Promise<AcademyPageVersionRow[]> {
    return queryAll<AcademyPageVersionRow>("SELECT * FROM academy_page_versions WHERE academy_id = $1 ORDER BY published_at DESC", [academyId]);
  },
  async version(academyId: string, id: string): Promise<AcademyPageVersionRow | undefined> {
    return queryOne<AcademyPageVersionRow>("SELECT * FROM academy_page_versions WHERE id = $1 AND academy_id = $2", [id, academyId]);
  },
};

// ---------- Stripe webhook idempotency ----------
// Stripe retries a webhook delivery on anything but a 2xx response, and
// can also occasionally deliver the same event twice even without a
// retry. markProcessed relies on stripe_event_id's UNIQUE constraint: the
// first caller to insert a given event id gets `true` (go ahead and
// process it); every later attempt at the same event id hits a conflict
// and gets `false` (already handled, skip).
export const StripeWebhookEvents = {
  async markProcessed(stripeEventId: string, eventType: string): Promise<boolean> {
    const id = newId();
    try {
      await exec("INSERT INTO stripe_webhook_events (id, stripe_event_id, event_type, created_at) VALUES ($1, $2, $3, $4)", [
        id,
        stripeEventId,
        eventType,
        nowIso(),
      ]);
      return true;
    } catch {
      return false;
    }
  },
};
