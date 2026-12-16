"use server";

// Step one of getting started: an organisation (business, charity or public body) registers and gets an ACCOUNT with an
// account number. No academy is made here: academies are created afterwards, under the account (lib/actions/accountAcademy.ts),
// with the full academy wizard: language, "Describe your academy" AI, template, plan, logo and picture.
import { redirect } from "next/navigation";
import { hashPassword } from "@/lib/auth";
import { Accounts } from "@/lib/accounts";
import { setAccountCookie } from "@/lib/accountAuth";
import { validateEmailIsReal } from "@/lib/emailValidation";
import { parseContactDetails, parseCompanyName } from "@/lib/contactDetails";
import { consumeSignupProof } from "@/lib/signupEmail";
import { TERMS_VERSION } from "@/lib/terms";
import { bucketKey, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";
import type { FormState } from "./auth";

const SECTORS = ["business", "charity", "public_sector"];

export async function registerOrganisation(_prevState: FormState, formData: FormData): Promise<FormState> {
  const companyName = parseCompanyName(formData.get("companyName"));
  const sectorRaw = String(formData.get("sector") || "business");
  const sector = SECTORS.includes(sectorRaw) ? sectorRaw : "business";
  const adminName = String(formData.get("adminName") || "").trim().slice(0, 120);
  const adminEmail = String(formData.get("adminEmail") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");

  if (!companyName || !adminName || !adminEmail || !password) {
    return { error: "Please give your organisation's name, your name, your email and a password." };
  }
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  // The Terms & Conditions must be accepted, and it must be the version currently published.
  if (formData.get("acceptTerms") !== "on") return { error: "Please read and accept the Terms & Conditions to register." };
  if (String(formData.get("termsVersion") || "") !== TERMS_VERSION) {
    return { error: "The Terms & Conditions have just been updated. Please reload this page and read the latest version." };
  }

  // Telephone number and postal address of the organisation.
  const contact = parseContactDetails((name) => formData.get(name));
  if (!contact.ok) return { error: contact.error };

  // Registering sends email, so cap it per visitor address: 10 attempts an hour.
  const bucket = bucketKey("register-ip", await clientIp());
  if (await isLimited(bucket, 10, 3600)) return { error: "Too many attempts from your connection. Please try again in an hour." };
  await recordAttempt(bucket);

  const emailCheck = await validateEmailIsReal(adminEmail);
  if (!emailCheck.valid) return { error: emailCheck.reason || "Please enter a valid email address." };

  // One account (and account number) per owner email.
  const existing = await Accounts.byEmail(adminEmail);
  if (existing) {
    return { error: `This email already has an account (${existing.account_number}). Sign in to your account to add an academy.` };
  }

  // The email address must have been proved with the emailed code. Checked last, just before anything is created, because
  // each proof works only once: a refused form earlier on must not use it up.
  if (!(await consumeSignupProof(adminEmail, String(formData.get("emailProof") || "")))) {
    return { error: "Please verify your email again with a new code before registering." };
  }

  const account = await Accounts.create({
    name: companyName,
    sector,
    ownerName: adminName,
    ownerEmail: adminEmail,
    passwordHash: await hashPassword(password),
    contact: contact.value,
    termsVersion: TERMS_VERSION,
  });
  await setAccountCookie(account);
  console.log(`[register] account ${account.account_number} created`);

  // Straight on to making the first academy; a plan picked on the pricing page is carried along.
  const plan = String(formData.get("plan") || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 40);
  redirect(`/account/new?welcome=1${plan ? `&plan=${encodeURIComponent(plan)}` : ""}`);
}
