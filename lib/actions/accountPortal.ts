"use server";

import { redirect } from "next/navigation";
import { hashPassword, setSessionCookie, spendPasswordTime, verifyPassword } from "@/lib/auth";
import { getAccountSession, setAccountCookie, clearAccountCookie } from "@/lib/accountAuth";
import { Accounts, accountForResetToken, createAccountResetToken, ensureOwnerAdmin, normalizeEmail, consumeAccountResetToken } from "@/lib/accounts";
import { sendEmail } from "@/lib/email";
import { currentOrigin } from "@/lib/requestOrigin";
import { bucketKey, clearAttempts, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";

export type PortalState = { error?: string; info?: string; email?: string } | undefined;

export async function accountLogin(_prev: PortalState, formData: FormData): Promise<PortalState> {
  const email = normalizeEmail(String(formData.get("email") || ""));
  const password = String(formData.get("password") || "");
  if (!email || !password) return { error: "Please enter your email and password.", email };

  // Same protection as the academy sign-in: only FAILED attempts count, per account and per visitor address.
  const acct = bucketKey("account-login", email);
  const byIp = bucketKey("account-login-ip", await clientIp());
  if ((await isLimited(acct, 8, 900)) || (await isLimited(byIp, 100, 900))) return { error: "Too many attempts. Please try again in a few minutes.", email };

  const account = await Accounts.byEmail(email);
  if (!account || !account.is_active) {
    await spendPasswordTime(password); // same wait as a wrong password, so timing doesn't reveal which emails have an account
    await Promise.all([recordAttempt(acct), recordAttempt(byIp)]);
    return { error: "That email and password don't match an account.", email };
  }
  if (!(await verifyPassword(password, account.password_hash))) {
    await Promise.all([recordAttempt(acct), recordAttempt(byIp)]);
    return { error: "That email and password don't match an account.", email };
  }
  await clearAttempts(acct);
  await setAccountCookie(account);
  redirect("/account");
}

export async function accountLogout() {
  await clearAccountCookie();
  redirect("/account/login");
}

export async function requestAccountReset(_prev: PortalState, formData: FormData): Promise<PortalState> {
  const email = normalizeEmail(String(formData.get("email") || ""));
  const GENERIC = { info: "If that email has an account, we've sent a link to choose a new password. It works for one hour." };
  if (!email) return GENERIC;
  // At most 3 emails an hour per address and 10 per visitor, so the form can't flood anyone's inbox; the answer never changes.
  const acct = bucketKey("account-reset", email);
  const byIp = bucketKey("account-reset-ip", await clientIp());
  if ((await isLimited(acct, 3, 3600)) || (await isLimited(byIp, 10, 3600))) return GENERIC;
  await Promise.all([recordAttempt(acct), recordAttempt(byIp)]);
  const account = await Accounts.byEmail(email);
  if (account && account.is_active) {
    const token = await createAccountResetToken(account.id);
    const link = `${await currentOrigin()}/account/reset?token=${token}`;
    const text = `Hello ${account.owner_name},\n\nUse this link to choose a new password for your SkillsAcademy.ai account ${account.account_number}:\n${link}\n\nIt works for one hour. If you didn't ask for it, you can ignore this email.`;
    await sendEmail({ to: account.owner_email, subject: "Choose a new password for your account", text, html: `<p>Hello ${esc(account.owner_name)},</p><p>Use this link to choose a new password for your SkillsAcademy.ai account <b>${esc(account.account_number)}</b>:</p><p><a href="${link}">${link}</a></p><p>It works for one hour. If you didn't ask for it, you can ignore this email.</p>` });
  }
  return GENERIC;
}

export async function resetAccountPassword(_prev: PortalState, formData: FormData): Promise<PortalState> {
  const token = String(formData.get("token") || "");
  const password = String(formData.get("password") || "");
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  if (password !== String(formData.get("confirmPassword") || "")) return { error: "The two passwords don't match." };
  const found = await accountForResetToken(token);
  if (!found) return { error: "This link has expired or was already used. Ask for a new one." };
  await Accounts.setPassword(found.account, await hashPassword(password));
  await consumeAccountResetToken(found.tokenId);
  const fresh = (await Accounts.byId(found.account.id))!;
  await setAccountCookie(fresh);
  redirect("/account");
}

/** Opens one of the account's academies as its admin (the owner's own admin sign-in there). */
export async function openAcademy(academyId: string, to?: string) {
  const account = await getAccountSession();
  if (!account) redirect("/account/login");
  const academy = await Accounts.owns(account.id, academyId);
  if (!academy) redirect("/account");
  const admin = await ensureOwnerAdmin(academy, account);
  if (!admin) redirect("/account?error=cannot-open");
  await setSessionCookie({ userId: admin.id, role: "ACADEMY_ADMIN", academyId: academy.id, academySlug: academy.slug, name: admin.name, email: admin.email });
  redirect(`/a/${academy.slug}/${to === "billing" ? "admin/billing" : "admin"}`);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
