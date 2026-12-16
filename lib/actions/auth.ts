"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Academies, Users, SuperAdmins } from "@/lib/queries";
import { spendPasswordTime, verifyPassword, setSessionCookie, clearSessionCookie, setPendingCookie, readPendingCookie, clearPendingCookie } from "@/lib/auth";
import { twoFactorRequired, issueLoginCode, checkLoginCode } from "@/lib/superAdminTwoFactor";
import { safeLearnerNext } from "@/lib/nextPath";
import { ROLE_HOME } from "@/lib/roleHome";
import { getT, normalizeLang } from "@/lib/i18n";
import { saHref } from "@/lib/superAdminPath";
import { Accounts } from "@/lib/accounts";
import { setAccountCookie, clearAccountCookie } from "@/lib/accountAuth";
import { bucketKey, clearAttempts, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";

export type FormState = { error?: string; info?: string } | undefined;

export async function tenantLogin(slug: string, _prevState: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  const academy = await Academies.bySlug(slug);
  if (!academy) return { error: getT()("err_academy_not_found") };
  const t = getT(academy.language);

  // Slow down password guessing: per account and per visitor address. Only FAILED attempts count.
  const ip = await clientIp();
  const acctBucket = bucketKey("login-acct", slug, email);
  const ipBucket = bucketKey("login-ip", ip);
  if ((await isLimited(acctBucket, 8, 900)) || (await isLimited(ipBucket, 100, 900))) return { error: t("err_too_many_attempts") };

  const user = await Users.byAcademyAndEmail(academy.id, email);
  if (!user || !user.is_active) {
    await spendPasswordTime(password); // same wait as a wrong password, so timing doesn't reveal which emails exist
    await Promise.all([recordAttempt(acctBucket), recordAttempt(ipBucket)]);
    return { error: t("err_bad_login") };
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    await Promise.all([recordAttempt(acctBucket), recordAttempt(ipBucket)]);
    return { error: t("err_bad_login") };
  }
  await clearAttempts(acctBucket);

  // Note: login is intentionally NOT gated on user.email_verified_at.
  // Verification links are still generated and emailed everywhere an
  // account is created (see lib/emailVerification.ts and its call sites)
  // and still mark the account verified when clicked, but nothing blocks
  // login on that state — this was a deliberate product decision to turn
  // the capability off after it initially shipped as blocking. To make
  // login blocking again, reinstate a check here against
  // `user.email_verified_at` (git history has the exact prior version).

  await setSessionCookie({
    userId: user.id,
    role: user.role,
    academyId: academy.id,
    academySlug: academy.slug,
    name: user.name,
    email: user.email,
  });

  // The account owner signing in at one of their academies is signed in to their account too, so "All your academies" and
  // "Add another academy" are there without a second sign-in. Same password and the academy must belong to the account.
  if (user.role === "ACADEMY_ADMIN" && academy.account_id) {
    const account = await Accounts.byId(academy.account_id);
    if (account && account.is_active && account.owner_email === user.email.trim().toLowerCase() && (await verifyPassword(password, account.password_hash))) {
      await setAccountCookie(account);
    }
  }

  // Learners coming from a course page go back to where they were headed.
  const next = user.role === "LEARNER" ? safeLearnerNext(slug, formData.get("next")) : null;
  redirect(next ?? `/a/${slug}/${ROLE_HOME[user.role]}`);
}

export async function superAdminLogin(_prevState: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  const ip = await clientIp();
  const acctBucket = bucketKey("sa-login-acct", email);
  const ipBucket = bucketKey("sa-login-ip", ip);
  if ((await isLimited(acctBucket, 5, 900)) || (await isLimited(ipBucket, 15, 900))) {
    return { error: "Too many attempts. Please wait a few minutes and try again." };
  }

  const admin = await SuperAdmins.byEmail(email);
  if (!admin) {
    await spendPasswordTime(password);
    await Promise.all([recordAttempt(acctBucket), recordAttempt(ipBucket)]);
    return { error: "Invalid email or password." };
  }

  const ok = await verifyPassword(password, admin.password_hash);
  if (!ok) {
    await Promise.all([recordAttempt(acctBucket), recordAttempt(ipBucket)]);
    return { error: "Invalid email or password." };
  }
  await clearAttempts(acctBucket);

  if (twoFactorRequired()) {
    const issued = await issueLoginCode(admin);
    if (!issued.ok) return { error: issued.error };
    await setPendingCookie(admin.id, issued.challengeId);
    redirect(saHref("/super-admin/login/verify"));
  }

  await startSuperAdminSession(admin);
  redirect(saHref("/super-admin"));
}

async function startSuperAdminSession(admin: { id: string; name: string; email: string }) {
  await clearPendingCookie();
  await setSessionCookie({
    userId: admin.id,
    role: "SUPER_ADMIN",
    academyId: null,
    academySlug: null,
    name: admin.name,
    email: admin.email,
  });
}

/** Step two of the Super Admin sign-in: the 6-digit code that was emailed. */
export async function superAdminVerifyCode(_prevState: FormState, formData: FormData): Promise<FormState> {
  const pending = await readPendingCookie();
  if (!pending) redirect(saHref("/super-admin/login"));
  const admin = await SuperAdmins.byId(pending.adminId);
  if (!admin) redirect(saHref("/super-admin/login"));
  const result = await checkLoginCode(admin.id, pending.challengeId, String(formData.get("code") || ""));
  if (!result.ok) {
    if (result.expired) {
      await clearPendingCookie();
      redirect(saHref("/super-admin/login") + "?expired=1");
    }
    return { error: result.error };
  }
  await startSuperAdminSession(admin);
  redirect(saHref("/super-admin"));
}

/** "Send a new code" on the code screen. */
export async function superAdminResendCode(_prevState: FormState): Promise<FormState> {
  const pending = await readPendingCookie();
  if (!pending) redirect(saHref("/super-admin/login"));
  const admin = await SuperAdmins.byId(pending.adminId);
  if (!admin) redirect(saHref("/super-admin/login"));
  const issued = await issueLoginCode(admin);
  if (!issued.ok) return { error: issued.error };
  await setPendingCookie(admin.id, issued.challengeId);
  return { info: "A new code has been emailed." };
}

export async function logout(formData: FormData) {
  // Only ever redirect to a page on this site ("/x"), never to "//evil.com" or "https://evil.com".
  const asked = String(formData.get("redirectTo") || "/");
  const redirectTo = asked.startsWith("/") && !asked.startsWith("//") && !asked.includes("\\") ? asked : "/";
  await clearSessionCookie();
  await clearAccountCookie(); // signing out of an academy also signs out of the account that was opened with it
  revalidatePath("/", "layout");
  redirect(redirectTo);
}

export async function findAcademyAndRedirect(_prevState: FormState, formData: FormData): Promise<FormState> {
  const query = String(formData.get("slug") || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-");
  if (!query) return { error: "Enter your academy's web address." };
  const academy = await Academies.bySlug(query);
  if (!academy) return { error: `We couldn't find an academy at "${query}".` };
  redirect(`/a/${academy.slug}/login`);
}
