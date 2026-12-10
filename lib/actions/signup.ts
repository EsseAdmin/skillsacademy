"use server";

import { redirect } from "next/navigation";
import { Academies, Templates, Plans, Users } from "@/lib/queries";
import { hashPassword, setSessionCookie } from "@/lib/auth";
import { slugify } from "@/lib/utils";
import { validateEmailIsReal } from "@/lib/emailValidation";
import { sanitizeAcademyPlan } from "@/lib/ai";
import { queueAcademyPlan } from "@/lib/aiAcademyPlan";
import { parseContactDetails, parseCompanyName } from "@/lib/contactDetails";
import { consumeSignupProof } from "@/lib/signupEmail";
import { normalizeLang } from "@/lib/i18n";
import { sniffImageExtension } from "@/lib/imageSniff";
import { saveFile } from "@/lib/storage";
import { TERMS_VERSION } from "@/lib/terms";
import { bucketKey, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";
import type { FormState } from "./auth";

export async function signupAcademy(_prevState: FormState, formData: FormData): Promise<FormState> {
  const startedAt = Date.now();
  const orgName = String(formData.get("orgName") || "").trim();
  const sector = String(formData.get("sector") || "business");
  const templateKey = String(formData.get("template") || "");
  const planKey = String(formData.get("plan") || "");
  const adminName = String(formData.get("adminName") || "").trim();
  const adminEmail = String(formData.get("adminEmail") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");
  let slug = slugify(String(formData.get("slug") || orgName));

  if (!orgName || !adminName || !adminEmail || !password || !templateKey || !planKey) {
    return { error: "Please complete every step before creating your academy." };
  }
  if (password.length < 8) {
    return { error: "Password must be at least 8 characters." };
  }
  if (!slug) {
    return { error: "Please choose a valid academy web address." };
  }
  // The Terms & Conditions (step 5) must be accepted, and it must be the version currently published.
  if (formData.get("acceptTerms") !== "on") {
    return { error: "Please read and accept the Terms & Conditions to create your academy." };
  }
  if (String(formData.get("termsVersion") || "") !== TERMS_VERSION) {
    return { error: "The Terms & Conditions have just been updated. Please reload this page and read the latest version." };
  }

  // Telephone number and postal address (step 4).
  const contact = parseContactDetails((name) => formData.get(name));
  if (!contact.ok) return { error: contact.error };

  // Creating an academy sends email and can start AI work, so cap it per visitor address: 10 attempts an hour.
  const signupBucket = bucketKey("signup-ip", await clientIp());
  if (await isLimited(signupBucket, 10, 3600)) return { error: "Too many attempts from your connection. Please try again in an hour." };
  await recordAttempt(signupBucket);

  // Optional company logo: checked now (before anything is created) so a bad file can't leave a half-made academy.
  let logo: { buf: Buffer; ext: string } | null = null;
  const logoFile = formData.get("logo");
  if (logoFile instanceof File && logoFile.size > 0) {
    if (logoFile.size > 2 * 1024 * 1024) return { error: "That logo is too large — please use an image under 2MB (you can also add it later under Academy Site)." };
    const buf = Buffer.from(await logoFile.arrayBuffer());
    const ext = sniffImageExtension(buf);
    if (!ext) return { error: "The logo must be a PNG, JPG, GIF, WebP or SVG image." };
    logo = { buf, ext };
  }

  const emailCheck = await validateEmailIsReal(adminEmail);
  if (!emailCheck.valid) {
    return { error: emailCheck.reason || "Please enter a valid email address." };
  }

  if (await Academies.slugExists(slug)) {
    slug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  const templates = await Templates.all();
  const plans = await Plans.all(true);
  const template = templates.find((t) => t.key === templateKey);
  const plan = plans.find((p) => p.key === planKey);
  if (!template || !plan) {
    return { error: "Please choose a valid template and plan." };
  }

  // The email address must have been proved with the emailed code (step 4). Checked last, just before anything is created, because
  // each proof works only once: a refused form earlier on must not use it up.
  if (!(await consumeSignupProof(adminEmail, String(formData.get("emailProof") || "")))) {
    return { error: "Please verify your email again with a new code before creating your academy." };
  }

  const academy = await Academies.create({
    slug,
    name: orgName,
    sector,
    template_id: template.id,
    plan_id: plan.id,
    trial_days: plan.trial_days,
    logo_text: orgName,
    contact_email: adminEmail,
    language: normalizeLang(formData.get("language")),
  });

  await Academies.recordTerms(academy.id, TERMS_VERSION, adminEmail);
  await Academies.recordContact(academy.id, contact.value, parseCompanyName(formData.get("companyName")));

  if (logo) {
    try {
      const key = `academy-logos/${academy.id}/${crypto.randomUUID()}.${logo.ext}`;
      await saveFile(key, logo.buf);
      await Academies.setLogoImage(academy.id, key);
    } catch (err) {
      console.error(`[signup] Couldn't save the logo for ${academy.slug}:`, err);
    }
  }

  const admin = await Users.create({
    academy_id: academy.id,
    role: "ACADEMY_ADMIN",
    name: adminName,
    email: adminEmail,
    password_hash: await hashPassword(password),
    // The address was proved with the emailed code before the academy could be created.
    email_verified: true,
  });

  await setSessionCookie({
    userId: admin.id,
    role: "ACADEMY_ADMIN",
    academyId: academy.id,
    academySlug: academy.slug,
    name: admin.name,
    email: admin.email,
  });

  // If the admin used the "Describe your academy" AI step earlier in the
  // wizard, apply the plan they reviewed now that a real academy_id/user
  // exists to attach it to. Deliberately never lets a bad/corrupted plan
  // block signup itself — the academy and admin account above are already
  // created and real; if this fails, log it and continue to the dashboard,
  // where everything the plan would have added (template, homepage
  // content, courses) can still be added manually.
  const aiPlanRaw = String(formData.get("aiPlan") || "");
  if (aiPlanRaw) {
    try {
      const plan = sanitizeAcademyPlan(JSON.parse(aiPlanRaw));
      if (plan) {
        const useAiTemplate = String(formData.get("useAiTemplate") || "") === "1";
        // Only the structure (theme, homepage, courses) is saved here, which is
        // fast. The course pictures are queued and drawn step by step from the admin
        // dashboard right after sign-up, so this request stays short.
        await queueAcademyPlan({ academyId: academy.id, createdByUserId: admin.id, plan, switchTemplate: useAiTemplate });
        console.log(`[signup] AI plan queued for ${academy.slug} (${Date.now() - startedAt}ms total so far)`);
      }
    } catch (err) {
      console.error(`[ai] Failed to apply AI academy plan for new academy ${academy.id} (${academy.slug}):`, err);
    }
  }

  console.log(`[signup] ${academy.slug} created in ${Date.now() - startedAt}ms`);
  redirect(`/a/${slug}/admin?welcome=1`);
}
