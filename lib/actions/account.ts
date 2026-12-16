"use server";

import { revalidatePath } from "next/cache";
import { Academies, Users } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { setSessionCookie } from "@/lib/auth";
import { validateEmailIsReal } from "@/lib/emailValidation";
import { parseContactDetails, parseCompanyName } from "@/lib/contactDetails";
import { consumeSignupProof, sendSignupCode, verifySignupCode } from "@/lib/signupEmail";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";
import { sendEmail } from "@/lib/email";

// The academy admin's Account Settings: company name, their own name, the academy's name, email, telephone and address.
// Changing the EMAIL is the one sensitive part: the new address is never saved until the person has typed back a 6-digit
// code that was emailed to it (the same proof used when an academy is created), so nobody can point an account at an
// address they don't control. The code can only be requested by a signed-in academy admin.

export type CodeSendState = { ok: boolean; error?: string };
export type CodeVerifyState = { ok: boolean; error?: string; proof?: string };
export type AccountState = { error?: string; success?: string } | undefined;

const normalise = (e: unknown) => String(e ?? "").trim().toLowerCase();

/** Emails a 6-digit code to the NEW address. Capped per admin (10 an hour) and per address (5 an hour). */
export async function sendEmailChangeCode(slug: string, newEmail: string): Promise<CodeSendState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const address = normalise(newEmail);
  if (!address) return { ok: false, error: "Please enter the new email address first." };
  if (address === normalise(session.email)) return { ok: false, error: "That is already your email address." };
  const existing = await Users.byAcademyAndEmail(session.academyId!, address);
  if (existing && existing.id !== session.userId) return { ok: false, error: "Someone else in this academy already uses that email address." };

  const adminBucket = bucketKey("account-code-admin", session.userId);
  if (await isLimited(adminBucket, 10, 3600)) return { ok: false, error: "Too many codes requested. Please try again in an hour." };
  const emailBucket = bucketKey("signup-code-email", address); // shared with sign-up so the per-address cap can't be dodged
  const emailLimited = await isLimited(emailBucket, 5, 3600);
  await recordAttempt(adminBucket);
  const result = await sendSignupCode(address, { emailLimited, purpose: "change" });
  if (result.ok) await recordAttempt(emailBucket);
  return result;
}

/** Checks the typed code and returns the proof the form submits with the new address. */
export async function verifyEmailChangeCode(slug: string, newEmail: string, code: string): Promise<CodeVerifyState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const bucket = bucketKey("account-verify-admin", session.userId);
  if (await isLimited(bucket, 30, 3600)) return { ok: false, error: "Too many attempts. Please try again in an hour." };
  await recordAttempt(bucket);
  return verifySignupCode(normalise(newEmail), String(code || ""));
}

export async function updateAccountSettings(slug: string, _prev: AccountState, formData: FormData): Promise<AccountState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.byId(session.academyId!);
  const user = await Users.byId(session.userId);
  if (!academy || !user) return { error: "We couldn't find your account. Please sign in again." };

  const adminName = String(formData.get("adminName") || "").replace(/\s+/g, " ").trim().slice(0, 100);
  const academyName = String(formData.get("academyName") || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const companyName = parseCompanyName(formData.get("companyName"));
  if (!adminName) return { error: "Please enter your name." };
  if (!academyName) return { error: "Please enter the academy name." };
  const contact = parseContactDetails((n) => formData.get(n));
  if (!contact.ok) return { error: contact.error };

  // Email: unchanged needs nothing; changed needs a real address, nobody else using it, and the emailed code.
  const newEmail = normalise(formData.get("email"));
  if (!newEmail) return { error: "Please enter your email address." };
  const emailChanged = newEmail !== normalise(user.email);
  if (emailChanged) {
    const check = await validateEmailIsReal(newEmail);
    if (!check.valid) return { error: check.reason || "Please enter a valid email address." };
    const clash = await Users.byAcademyAndEmail(academy.id, newEmail);
    if (clash && clash.id !== user.id) return { error: "Someone else in this academy already uses that email address." };
    if (!(await consumeSignupProof(newEmail, String(formData.get("emailProof") || "")))) {
      return { error: "Please verify the new email address with the code we send to it before saving." };
    }
  }

  // The display name in the sidebar follows the academy name only if it was following it before.
  const logoText = academy.logo_text === academy.name ? academyName : academy.logo_text;
  // The academy's contact email follows the admin's email when it was the admin's address.
  const contactEmail = emailChanged && normalise(academy.contact_email) === normalise(user.email) ? newEmail : academy.contact_email;

  await Academies.updateAccount(academy.id, { companyName, name: academyName, logoText, contactEmail, contact: contact.value });
  await Users.updateProfile(user.id, adminName, emailChanged ? newEmail : user.email);

  // The session cookie carries the name and email, so it is reissued with the new ones.
  await setSessionCookie({ ...session, name: adminName, email: emailChanged ? newEmail : user.email });

  if (emailChanged) {
    // Tell the OLD address, so a change nobody asked for is noticed. Best effort: the change is already saved.
    const text = `The sign-in email for your SkillsAcademy.ai academy "${academyName}" was changed to ${newEmail}.\n\nIf you did this, there is nothing more to do. If you did not, please contact support straight away.`;
    sendEmail({ to: user.email, subject: "Your SkillsAcademy.ai sign-in email was changed", html: `<p>${text.replace(/\n\n/g, "</p><p>").replace(/&/g, "&amp;")}</p>`, text }).catch(() => {});
  }

  revalidatePath(`/a/${slug}`, "layout");
  return { success: emailChanged ? "Saved. Your sign-in email is now " + newEmail + "." : "Your account details have been saved." };
}
