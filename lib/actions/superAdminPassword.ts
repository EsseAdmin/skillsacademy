"use server";

import { requireSuperAdminSession } from "@/lib/authz";
import { SuperAdmins } from "@/lib/queries";
import { hashPassword, setSessionCookie, verifyPassword } from "@/lib/auth";
import { bucketKey, clearAttempts, isLimited, recordAttempt } from "@/lib/rateLimit";
import { checkLoginCode, codeRecipient, issueLoginCode, maskEmail, twoFactorState } from "@/lib/superAdminTwoFactor";
import { checkNewSuperAdminPassword } from "@/lib/superAdminPassword";
import { sendEmail } from "@/lib/email";

// Changing the Super Admin password takes two proofs: the CURRENT password (authentication: it must be typed again even though
// the person is signed in) and a 6-digit code emailed to the owner's inbox (verification: same inbox as the sign-in code).
// On success every other session is signed out (the session cookie is tied to the password) and the owner is emailed.

export type SendState = { ok: boolean; error?: string; challengeId?: string; sentTo?: string };
export type ChangeState = { ok?: boolean; error?: string; expired?: boolean } | undefined;

/** True when a code email can be delivered: a mail key is set, or codes are deliberately forced on (development / tests, where the message is captured). */
function canEmailCodes(): boolean {
  return !!process.env.RESEND_API_KEY || twoFactorState() === "on";
}

async function failedAttempts(adminId: string) {
  return bucketKey("sa-pw-change", adminId);
}

/** Step 1: prove the current password, and have a code emailed. */
export async function sendPasswordChangeCode(currentPassword: string): Promise<SendState> {
  const session = await requireSuperAdminSession();
  const admin = await SuperAdmins.byId(session.userId);
  if (!admin) return { ok: false, error: "Your account could not be found. Please sign in again." };
  if (!canEmailCodes()) return { ok: false, error: "Email isn't set up on this site yet, so a verification code can't be sent. Set it up on the System check page first." };

  const bucket = await failedAttempts(admin.id);
  if (await isLimited(bucket, 5, 900)) return { ok: false, error: "Too many wrong passwords. Please wait a few minutes and try again." };
  if (!(await verifyPassword(String(currentPassword || ""), admin.password_hash))) {
    await recordAttempt(bucket);
    return { ok: false, error: "That isn't your current password." };
  }
  const issued = await issueLoginCode(admin, "password");
  if (!issued.ok) return { ok: false, error: issued.error };
  return { ok: true, challengeId: issued.challengeId, sentTo: maskEmail(await codeRecipient(admin.email)) };
}

/** Step 2: current password + emailed code + a new password that follows the rules. */
export async function changeSuperAdminPassword(_prev: ChangeState, formData: FormData): Promise<ChangeState> {
  const session = await requireSuperAdminSession();
  const admin = await SuperAdmins.byId(session.userId);
  if (!admin) return { error: "Your account could not be found. Please sign in again." };

  const current = String(formData.get("currentPassword") || "");
  const next = String(formData.get("newPassword") || "");
  const confirm = String(formData.get("confirmPassword") || "");
  const challengeId = String(formData.get("challengeId") || "");
  const code = String(formData.get("code") || "");

  const bucket = await failedAttempts(admin.id);
  if (await isLimited(bucket, 5, 900)) return { error: "Too many wrong passwords. Please wait a few minutes and try again." };
  if (!(await verifyPassword(current, admin.password_hash))) {
    await recordAttempt(bucket);
    return { error: "That isn't your current password." };
  }
  const problem = checkNewSuperAdminPassword(next, confirm, current, admin.email);
  if (problem) return { error: problem };
  if (!challengeId) return { error: "Please ask for a verification code first." };

  // The code is checked last and is single-use, so a refused password above never uses it up.
  const checked = await checkLoginCode(admin.id, challengeId, code, "password");
  if (!checked.ok) return { error: checked.error, expired: checked.expired };

  await SuperAdmins.setPassword(admin.id, await hashPassword(next));
  await clearAttempts(bucket);
  // The session cookie carries a fingerprint of the password, so this signs every OTHER browser out. Re-issue this one's.
  await setSessionCookie({ userId: admin.id, role: "SUPER_ADMIN", academyId: null, academySlug: null, name: admin.name, email: admin.email });

  const text = `The SkillsAcademy.ai Platform Admin password for ${admin.email} was just changed, and every other signed-in session was signed out.\n\nIf this wasn't you, treat the account as compromised: the person who changed it knew your old password and could read this inbox.`;
  sendEmail({ to: await codeRecipient(admin.email), subject: "Your Platform Admin password was changed", html: `<p>${text.replace(/\n\n/g, "</p><p>").replace(/&/g, "&amp;")}</p>`, text }).catch(() => {});
  return { ok: true };
}
