// Proof that a person controls an email address, required BEFORE an academy can be created (step 4 of sign-up).
//
// Flow: the wizard asks for a 6-digit code to be emailed (sendSignupCode), the person types it back (verifySignupCode) and gets
// a signed "proof" that the wizard submits with the rest of the form. The server action that creates the academy then calls
// consumeSignupProof, which accepts each proof once, only for the address that was verified, and only for a short time.
//
// Only keyed hashes are stored (the email and the code are never readable from the database).
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { exec, queryOne, newId } from "./db";
import { authSecret } from "./secret";
import { sendEmail } from "./email";
import { validateEmailIsReal } from "./emailValidation";

export const CODE_TTL_MS = 15 * 60 * 1000; // a code works for 15 minutes
export const MAX_WRONG_CODES = 5; // then it is cancelled and a new one must be requested
export const RESEND_WAIT_MS = 30 * 1000; // wait between requests for the same address
export const PROOF_TTL_MS = 60 * 60 * 1000; // after verifying, the academy must be created within an hour

const normaliseEmail = (e: string) => e.trim().toLowerCase();
const hmac = (label: string, value: string) => createHmac("sha256", authSecret()).update(`${label}|${value}`).digest("hex");
const emailKey = (email: string) => hmac("signup-email", normaliseEmail(email));
const codeHash = (id: string, code: string) => hmac("signup-code", `${id}:${code}`);
const proofSignature = (id: string, key: string) => hmac("signup-proof", `${id}:${key}`);

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

interface CodeRow {
  id: string;
  email_key: string;
  code_hash: string;
  expires_at: string;
  attempts: number;
  verified_at: string | null;
  consumed_at: string | null;
  created_at: string;
}

export type SendResult = { ok: true } | { ok: false; error: string };

/** Creates and emails a fresh code for this address. Older unused codes for the same address stop working. */
export async function sendSignupCode(rawEmail: string, deps: { emailLimited: boolean; purpose?: "signup" | "change" }): Promise<SendResult> {
  const email = normaliseEmail(rawEmail);
  const check = await validateEmailIsReal(email);
  if (!check.valid) return { ok: false, error: check.reason || "Please enter a valid email address." };
  if (deps.emailLimited) return { ok: false, error: "Too many codes have been requested for this address. Please try again in an hour." };

  const key = emailKey(email);
  const last = await queryOne<{ created_at: string }>("SELECT created_at FROM signup_email_codes WHERE email_key = $1 ORDER BY created_at DESC LIMIT 1", [key]);
  if (last && Date.now() - new Date(last.created_at).getTime() < RESEND_WAIT_MS) {
    return { ok: false, error: "A code was just sent. Please wait a few seconds before asking for another." };
  }

  const id = newId();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = new Date();
  await exec("DELETE FROM signup_email_codes WHERE email_key = $1 AND consumed_at IS NULL", [key]);
  await exec(
    "INSERT INTO signup_email_codes (id, email_key, code_hash, expires_at, attempts, created_at) VALUES ($1, $2, $3, $4, 0, $5)",
    [id, key, codeHash(id, code), new Date(now.getTime() + CODE_TTL_MS).toISOString(), now.toISOString()]
  );

  const where = deps.purpose === "change" ? "your Account Settings page" : "the sign-up page";
  const text = `Your SkillsAcademy.ai verification code is ${code}.\n\nEnter it on ${where} to confirm this email address. It works for 15 minutes. If you didn't ask for it, you can ignore this email.`;
  const html = `
    <div style="font-family: -apple-system, Segoe UI, sans-serif; max-width: 480px; margin: 0 auto; color: #0B1F3B;">
      <p>Your SkillsAcademy.ai verification code is:</p>
      <p style="font-size: 32px; letter-spacing: 8px; font-weight: 700; margin: 20px 0;">${code}</p>
      <p>Enter it on ${where} to confirm this email address. It works for 15 minutes.</p>
      <p style="font-size:13px; color:#6b7280;">If you didn't ask for this, you can ignore this email.</p>
    </div>`;
  const sent = await sendEmail({ to: email, subject: "Your SkillsAcademy.ai verification code", html, text });
  // On a real deployment a failed send means the person can never verify, so say so. In local development, or when
  // SIGNUP_CODE_WITHOUT_MAIL=1 is set deliberately for an automated test run, and there is no mail key, sendEmail has already saved
  // the message to a temporary file the tests read, so carry on. (That file is on the server, so this is never a way round the check.)
  const noKeyOutsideLive = !sent.ok && !process.env.RESEND_API_KEY && (process.env.NODE_ENV !== "production" || process.env.SIGNUP_CODE_WITHOUT_MAIL === "1");
  if (!sent.ok && !noKeyOutsideLive) {
    await exec("DELETE FROM signup_email_codes WHERE id = $1", [id]);
    return { ok: false, error: "We couldn't send the email just now. Please check the address and try again in a minute." };
  }
  return { ok: true };
}

export type VerifyResult = { ok: true; proof: string } | { ok: false; error: string };

/** Checks the code the person typed. On success returns the proof the wizard submits with the form. */
export async function verifySignupCode(rawEmail: string, rawCode: string): Promise<VerifyResult> {
  const key = emailKey(rawEmail);
  const code = rawCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "Please enter the 6-digit code from the email." };

  const row = await queryOne<CodeRow>(
    "SELECT * FROM signup_email_codes WHERE email_key = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
    [key]
  );
  if (!row) return { ok: false, error: "No code is waiting for this address. Please ask for a new one." };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: "That code has expired. Please ask for a new one." };
  if (row.attempts >= MAX_WRONG_CODES) return { ok: false, error: "Too many wrong codes. Please ask for a new one." };

  if (!safeEqual(row.code_hash, codeHash(row.id, code))) {
    await exec("UPDATE signup_email_codes SET attempts = attempts + 1 WHERE id = $1", [row.id]);
    const left = MAX_WRONG_CODES - (row.attempts + 1);
    return { ok: false, error: left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. Please ask for a new one." };
  }
  await exec("UPDATE signup_email_codes SET verified_at = COALESCE(verified_at, $1) WHERE id = $2", [new Date().toISOString(), row.id]);
  return { ok: true, proof: `${row.id}.${proofSignature(row.id, key)}` };
}

/**
 * Accepts a proof once, for the address that was verified. Returns true only if it is genuine, was verified for THIS email,
 * is under an hour old, and has not been used before. It is marked used as part of the check.
 */
export async function consumeSignupProof(rawEmail: string, proof: string): Promise<boolean> {
  const [id, signature] = String(proof || "").split(".");
  if (!id || !signature) return false;
  const key = emailKey(rawEmail);
  if (!safeEqual(signature, proofSignature(id, key))) return false;
  const since = new Date(Date.now() - PROOF_TTL_MS).toISOString();
  const row = await queryOne<{ id: string }>(
    "UPDATE signup_email_codes SET consumed_at = $1 WHERE id = $2 AND email_key = $3 AND verified_at IS NOT NULL AND verified_at >= $4 AND consumed_at IS NULL RETURNING id",
    [new Date().toISOString(), id, key, since]
  );
  return !!row;
}
