"use server";

// Creates an academy under the signed-in account. This is the full academy-creation flow (language, "Describe your academy"
// AI plan, design template, plan, logo/picture, Terms) used for the account's first academy and for every one added later.
import { redirect } from "next/navigation";
import { Academies, Templates, Plans } from "@/lib/queries";
import { setSessionCookie } from "@/lib/auth";
import { Accounts, academyLimitFor, ensureOwnerAdmin } from "@/lib/accounts";
import { getAccountSession } from "@/lib/accountAuth";
import { slugify } from "@/lib/utils";
import { sanitizeAcademyPlan } from "@/lib/ai";
import { queueAcademyPlan } from "@/lib/aiAcademyPlan";
import { normalizeLang } from "@/lib/i18n";
import { sniffImageExtension } from "@/lib/imageSniff";
import { saveFile } from "@/lib/storage";
import { TERMS_VERSION } from "@/lib/terms";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";
import type { FormState } from "./auth";

const SECTORS = ["business", "charity", "public_sector"];

export async function createAcademy(_prev: FormState, formData: FormData): Promise<FormState> {
  const startedAt = Date.now();
  const account = await getAccountSession();
  if (!account) redirect("/account/login");

  const orgName = String(formData.get("orgName") || "").trim().slice(0, 120);
  const sectorRaw = String(formData.get("sector") || account.sector);
  const sector = SECTORS.includes(sectorRaw) ? sectorRaw : account.sector;
  const templateKey = String(formData.get("template") || "");
  const planKey = String(formData.get("plan") || "");
  let slug = slugify(String(formData.get("slug") || orgName));
  if (!orgName || !templateKey || !planKey) return { error: "Please complete every step before creating your academy." };
  if (!slug) return { error: "Please choose a valid academy web address." };

  // Terms: needed again only when the account hasn't accepted the version currently published.
  const needTerms = account.terms_version !== TERMS_VERSION;
  if (needTerms) {
    if (formData.get("acceptTerms") !== "on") return { error: "Please read and accept the Terms & Conditions to create your academy." };
    if (String(formData.get("termsVersion") || "") !== TERMS_VERSION) return { error: "The Terms & Conditions have just been updated. Please reload this page and read the latest version." };
  }

  if ((await Accounts.academyCount(account.id)) >= (await academyLimitFor(account))) {
    return { error: "This account has reached its limit on the number of academies. Please contact us to raise it." };
  }
  // Creating an academy can start AI work and, later, a Stripe customer, so it is rate limited: 10 an hour per account.
  const bucket = bucketKey("account-new-academy", account.id);
  if (await isLimited(bucket, 10, 3600)) return { error: "Too many academies created in a short time. Please try again in an hour." };
  await recordAttempt(bucket);

  // Optional picture/logo: checked before anything is created so a bad file can't leave a half-made academy.
  let logo: { buf: Buffer; ext: string } | null = null;
  const logoFile = formData.get("logo");
  if (logoFile instanceof File && logoFile.size > 0) {
    if (logoFile.size > 2 * 1024 * 1024) return { error: "That logo is too large — please use an image under 2MB (you can also add it later under Academy Site)." };
    const buf = Buffer.from(await logoFile.arrayBuffer());
    const ext = sniffImageExtension(buf);
    if (!ext) return { error: "The logo must be a PNG, JPG, GIF, WebP or SVG image." };
    logo = { buf, ext };
  }

  const template = (await Templates.all()).find((t) => t.key === templateKey);
  const plan = (await Plans.all(true)).find((p) => p.key === planKey);
  if (!template || !plan) return { error: "Please choose a valid template and plan." };
  if (await Academies.slugExists(slug)) slug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`;

  // The account's one free trial goes to its first academy; every later academy is billed on its plan from the start.
  const gotTrial = await Accounts.claimTrial(account.id);
  let academy;
  try {
    academy = await Academies.create({
      slug,
      name: orgName,
      sector,
      template_id: template.id,
      plan_id: plan.id,
      trial_days: gotTrial ? plan.trial_days : 0,
      logo_text: orgName,
      contact_email: account.owner_email,
      language: normalizeLang(formData.get("language")),
    });
  } catch (err) {
    if (gotTrial) await Accounts.releaseTrial(account.id);
    throw err;
  }
  await Accounts.attach(academy.id, account.id, !gotTrial);
  await Academies.recordTerms(academy.id, TERMS_VERSION, account.owner_email);
  if (needTerms) await Accounts.recordTerms(account.id, TERMS_VERSION);

  // The company's phone and address were given when it registered; older accounts copy them from their first academy.
  const contact = Accounts.contactOf(account);
  if (contact) await Academies.recordContact(academy.id, contact, account.name);
  else {
    const first = (await Accounts.academies(account.id)).find((a) => a.id !== academy.id);
    if (first) await Accounts.copyContact(first.id, academy.id);
  }

  if (logo) {
    try {
      const key = `academy-logos/${academy.id}/${crypto.randomUUID()}.${logo.ext}`;
      await saveFile(key, logo.buf);
      await Academies.setLogoImage(academy.id, key);
    } catch (err) {
      console.error(`[create-academy] Couldn't save the logo for ${academy.slug}:`, err);
    }
  }

  const admin = await ensureOwnerAdmin(academy, account);
  if (!admin) redirect("/account?error=cannot-open");
  await setSessionCookie({ userId: admin.id, role: "ACADEMY_ADMIN", academyId: academy.id, academySlug: academy.slug, name: admin.name, email: admin.email });

  // The AI plan they reviewed is applied now that the real academy exists. It must never block creation: the academy is
  // already real, and whatever the plan would have added can still be added by hand.
  const aiPlanRaw = String(formData.get("aiPlan") || "");
  if (aiPlanRaw) {
    try {
      const aiPlan = sanitizeAcademyPlan(JSON.parse(aiPlanRaw));
      if (aiPlan) {
        const useAiTemplate = String(formData.get("useAiTemplate") || "") === "1";
        // Only the structure (theme, homepage, courses) is saved here; the course pictures are drawn step by step afterwards.
        await queueAcademyPlan({ academyId: academy.id, createdByUserId: admin.id, plan: aiPlan, switchTemplate: useAiTemplate });
      }
    } catch (err) {
      console.error(`[ai] Failed to apply AI academy plan for new academy ${academy.id} (${academy.slug}):`, err);
    }
  }

  console.log(`[create-academy] ${academy.slug} created for ${account.account_number} in ${Date.now() - startedAt}ms`);
  redirect(gotTrial ? `/a/${academy.slug}/admin?welcome=1` : `/a/${academy.slug}/admin/billing?new=1&plan=${encodeURIComponent(plan.key)}`);
}
