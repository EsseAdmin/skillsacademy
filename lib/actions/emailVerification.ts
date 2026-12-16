"use server";

import { Academies, Users } from "@/lib/queries";
import { issueEmailVerificationEmail } from "@/lib/emailVerification";
import { getT } from "@/lib/i18n";
import { getSession } from "@/lib/auth";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";
import { revalidatePath } from "next/cache";

export type ResendVerificationState = { message: string } | undefined;

// Always returns the same generic message regardless of whether the email
// actually matches an account, or whether that account is already
// verified — otherwise this form could be used to enumerate which email
// addresses have accounts at this academy (same reasoning as
// lib/actions/passwordReset.ts#requestPasswordReset).

export async function resendVerificationEmail(
  slug: string,
  _prevState: ResendVerificationState,
  formData: FormData
): Promise<ResendVerificationState> {
  const email = String(formData.get("email") || "").trim();
  const academy = await Academies.bySlug(slug);
  const GENERIC_MESSAGE = getT(academy?.language)("verify_sent");
  if (!email) return { message: GENERIC_MESSAGE };
  if (!academy) return { message: GENERIC_MESSAGE };

  const user = await Users.byAcademyAndEmail(academy.id, email);
  if (user && user.is_active && !user.email_verified_at) {
    await issueEmailVerificationEmail(academy, user, slug);
  }

  return { message: GENERIC_MESSAGE };
}

export type ResendMineState = { ok?: boolean; message?: string; error?: string } | undefined;

/**
 * "Send me a new link" for the signed-in learner who still has to verify their email. One a minute and five an hour per account,
 * so the button can't be used to flood an inbox.
 */
export async function resendMyVerificationEmail(slug: string, _prev: ResendMineState): Promise<ResendMineState> {
  const session = await getSession();
  if (!session || session.role !== "LEARNER" || session.academySlug !== slug) return { error: getT()("err_academy_not_found") };
  const academy = await Academies.bySlug(slug);
  if (!academy) return { error: getT()("err_academy_not_found") };
  const t = getT(academy.language);
  const user = await Users.byId(session.userId);
  if (!user || !user.is_active) return { error: t("err_academy_not_found") };
  if (user.email_verified_at) {
    revalidatePath(`/a/${slug}/verify-email`);
    return { ok: true, message: t("verify_need_done") };
  }
  const minute = bucketKey("verify-resend-min", user.id);
  const hour = bucketKey("verify-resend-hour", user.id);
  if ((await isLimited(minute, 1, 60)) || (await isLimited(hour, 5, 3600))) return { error: t("verify_need_wait") };
  await recordAttempt(minute);
  await recordAttempt(hour);
  try {
    await issueEmailVerificationEmail(academy, user, slug);
  } catch (err) {
    console.error(`[email] Failed to resend verification email for learner ${user.id} (${slug}):`, err);
    return { error: t("verify_need_failed") };
  }
  return { ok: true, message: t("verify_need_sent", { email: user.email }) };
}
