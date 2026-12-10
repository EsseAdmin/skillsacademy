"use server";

import { redirect } from "next/navigation";
import { Academies, Users, Plans } from "@/lib/queries";
import { hashPassword, setSessionCookie } from "@/lib/auth";
import { safeLearnerNext } from "@/lib/nextPath";
import { verifyNeededPath } from "@/lib/learnerAccess";
import { getT, normalizeLang } from "@/lib/i18n";
import { validateEmailIsReal } from "@/lib/emailValidation";
import { issueEmailVerificationEmail } from "@/lib/emailVerification";
import { bucketKey, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";

export type RegisterState = { error?: string } | undefined;

// Self-service learner sign-up for a specific academy — distinct from
// admin/instructor accounts, which are always provisioned by an academy
// admin via the People page (see lib/actions/users.ts). A learner picks
// their own password here and is signed in, but cannot open any course or
// module until they have clicked the verification link we email them (see
// lib/learnerAccess.ts and requireTenantSession in lib/authz.ts).
export async function registerLearner(slug: string, _prevState: RegisterState, formData: FormData): Promise<RegisterState> {
  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");
  const confirmPassword = String(formData.get("confirmPassword") || "");

  const academy = await Academies.bySlug(slug);
  if (!academy) return { error: getT()("err_academy_not_found") };
  const lang = normalizeLang(academy.language);
  const t = getT(lang);

  if (!name || !email) return { error: t("err_name_email_required") };
  if (password.length < 8) return { error: t("err_password_short") };
  if (password !== confirmPassword) return { error: t("err_password_mismatch") };

  // Stop scripted mass sign-ups: 60 per visitor address per hour (a classroom behind one school connection is fine).
  const regBucket = bucketKey("register-ip", await clientIp());
  if (await isLimited(regBucket, 60, 3600)) return { error: t("err_too_many_attempts") };
  await recordAttempt(regBucket);

  // The checker's own explanation is English-only, so other languages get the generic wording.
  const emailCheck = await validateEmailIsReal(email);
  if (!emailCheck.valid) return { error: (lang === "en" && emailCheck.reason) || t("err_valid_email") };

  const existing = await Users.byAcademyAndEmail(academy.id, email);
  if (existing) return { error: t("err_account_exists") };

  // Same learner-capacity check as the admin "People" page's addUser, so
  // self-registration can't let an academy exceed what its plan allows.
  const plan = await Plans.byId(academy.plan_id);
  if (plan?.max_learners != null) {
    const currentLearners = (await Users.listByAcademy(academy.id, "LEARNER")).length;
    if (currentLearners >= plan.max_learners) {
      return { error: t("err_learner_limit", { name: academy.name }) };
    }
  }

  const newUser = await Users.create({
    academy_id: academy.id,
    role: "LEARNER",
    name,
    email,
    password_hash: await hashPassword(password),
    self_registered: true,
  });

  await setSessionCookie({
    userId: newUser.id,
    role: newUser.role,
    academyId: academy.id,
    academySlug: academy.slug,
    name: newUser.name,
    email: newUser.email,
  });

  try {
    await issueEmailVerificationEmail(academy, newUser, slug, safeLearnerNext(slug, formData.get("next")) ?? undefined);
  } catch (err) {
    console.error(`[email] Failed to send verification email for new learner ${newUser.id} (${slug}):`, err);
  }

  // Not into the courses yet: first the page that asks them to open the link we just emailed.
  redirect(verifyNeededPath(slug));
}
