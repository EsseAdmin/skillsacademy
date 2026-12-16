"use server";

import { bucketKey, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";
import { sendSignupCode, verifySignupCode } from "@/lib/signupEmail";

export type CodeSendState = { ok: boolean; error?: string };
export type CodeVerifyState = { ok: boolean; error?: string; proof?: string };

// Step 4 of creating an academy: email a 6-digit code to the address the person typed. Capped per address (5 an hour) and
// per visitor connection (20 an hour) so the form can't be used to flood an inbox.
export async function sendSignupEmailCode(email: string): Promise<CodeSendState> {
  const address = String(email || "").trim().toLowerCase();
  if (!address) return { ok: false, error: "Please enter your work email first." };
  const ipBucket = bucketKey("signup-code-ip", await clientIp());
  if (await isLimited(ipBucket, 20, 3600)) return { ok: false, error: "Too many requests from your connection. Please try again in an hour." };
  const emailBucket = bucketKey("signup-code-email", address);
  const emailLimited = await isLimited(emailBucket, 5, 3600);
  await recordAttempt(ipBucket);
  const result = await sendSignupCode(address, { emailLimited });
  if (result.ok) await recordAttempt(emailBucket);
  return result;
}

// Checks the typed code. Wrong guesses are limited both per code (5) and per visitor connection (30 an hour).
export async function verifySignupEmailCode(email: string, code: string): Promise<CodeVerifyState> {
  const ipBucket = bucketKey("signup-verify-ip", await clientIp());
  if (await isLimited(ipBucket, 30, 3600)) return { ok: false, error: "Too many attempts from your connection. Please try again in an hour." };
  await recordAttempt(ipBucket);
  return verifySignupCode(String(email || ""), String(code || ""));
}
