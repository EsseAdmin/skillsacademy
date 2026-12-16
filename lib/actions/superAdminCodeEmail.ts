"use server";

import { requireSuperAdminSession } from "@/lib/authz";
import { PlatformSettings, SuperAdmins } from "@/lib/queries";
import { verifyPassword } from "@/lib/auth";
import { bucketKey, clearAttempts, isLimited, recordAttempt } from "@/lib/rateLimit";
import { codeRecipient, isValidCodeEmail } from "@/lib/superAdminTwoFactor";
import { sendEmail } from "@/lib/email";

export type CodeEmailState = { ok?: boolean; error?: string; to?: string } | undefined;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Changes the inbox that receives the Super Admin sign-in code. The current password must be typed again (the person is
 * signed in, but this decides who can sign in next time), the new address gets a message saying it now receives the codes,
 * and the address that used to receive them is told about the change.
 */
export async function changeCodeEmail(_prev: CodeEmailState, formData: FormData): Promise<CodeEmailState> {
  const session = await requireSuperAdminSession();
  const admin = await SuperAdmins.byId(session.userId);
  if (!admin) return { error: "Your account could not be found. Please sign in again." };
  const next = String(formData.get("email") || "").trim().toLowerCase();
  const password = String(formData.get("currentPassword") || "");
  if (!isValidCodeEmail(next)) return { error: "Please enter a valid email address." };

  const bucket = bucketKey("sa-code-email", admin.id);
  if (await isLimited(bucket, 5, 900)) return { error: "Too many wrong passwords. Please wait a few minutes and try again." };
  if (!(await verifyPassword(password, admin.password_hash))) {
    await recordAttempt(bucket);
    return { error: "That isn't your current password." };
  }
  await clearAttempts(bucket);

  const previous = await codeRecipient(admin.email);
  await PlatformSettings.set("super_admin_code_email", next);

  const body = `The email address that receives the SkillsAcademy.ai Platform Admin sign-in codes was changed to ${next}.`;
  await Promise.allSettled([
    sendEmail({ to: next, subject: "You now receive the Platform Admin sign-in codes", text: `${body}\n\nFrom now on, each time the Platform Admin signs in, the 6-digit code is sent to this inbox.`, html: `<p>${esc(body)}</p><p>From now on, each time the Platform Admin signs in, the 6-digit code is sent to this inbox.</p>` }),
    previous.toLowerCase() !== next
      ? sendEmail({ to: previous, subject: "Platform Admin sign-in codes now go to another address", text: `${body}\n\nIf this wasn't you, sign in and change it back, and change your password.`, html: `<p>${esc(body)}</p><p>If this wasn't you, sign in and change it back, and change your password.</p>` })
      : Promise.resolve(),
  ]);
  return { ok: true, to: next };
}
