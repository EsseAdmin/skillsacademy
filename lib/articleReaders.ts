// Insights readers: a visitor registers (name, work email, a code emailed to them) to read the full text of an article on the public site.
// Everyone can read the title, summary, key takeaways and sources. Only a keyed hash of each code is stored. A registered reader gets a signed
// cookie (a year) that holds only their reader id; the server also checks the reader still exists on every article request, so removing a reader
// in Super Admin takes effect at once.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { exec, queryAll, queryOne, newId, nowIso } from "./db";
import { authSecret } from "./secret";
import { sendEmail } from "./email";
import { validateEmailIsReal } from "./emailValidation";

export const READER_COOKIE = "sa_reader";
export const READER_COOKIE_DAYS = 365;
export const CODE_TTL_MS = 15 * 60 * 1000;
export const MAX_WRONG_CODES = 5;
export const RESEND_WAIT_MS = 30 * 1000;

export interface ArticleReader {
  id: string;
  name: string;
  email: string;
  first_article: string | null;
  marketing_consent_at: string | null;
  privacy_ack_at: string | null;
  created_at: string;
  last_seen_at: string | null;
}

export const normaliseEmail = (e: string) => e.trim().toLowerCase();
const hmac = (label: string, value: string) => createHmac("sha256", authSecret()).update(`${label}|${value}`).digest("hex");
export const readerEmailKey = (email: string) => hmac("reader-email", normaliseEmail(email));
const codeHash = (id: string, code: string) => hmac("reader-code", `${id}:${code}`);
const cookieSignature = (readerId: string) => hmac("reader-cookie", readerId);

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A name for the lead list: trimmed, one line, 1 to 80 characters, no angle brackets. */
export function cleanReaderName(raw: unknown): string {
  return String(raw ?? "").replace(/[<>\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export type SendResult = { ok: true; existing: boolean } | { ok: false; error: string };

export interface CodeRequest {
  email: string;
  name: string;
  marketing: boolean;
  /** The box confirming they have read the privacy notice (needed the first time). */
  privacy: boolean;
  article: string | null;
  /** Set by the caller from the per-address and per-visitor throttles. */
  limited: boolean;
}

/**
 * Emails a fresh 6-digit code. A new reader must give a name; someone already registered (any browser) does not. Whether an address is
 * already registered is shown only through the form's next step, never as an error.
 */
export async function sendReaderCode(req: CodeRequest): Promise<SendResult> {
  const email = normaliseEmail(req.email);
  const check = await validateEmailIsReal(email);
  if (!check.valid) return { ok: false, error: check.reason || "Please enter a valid email address." };
  if (req.limited) return { ok: false, error: "Too many codes have been requested. Please try again in an hour." };

  const key = readerEmailKey(email);
  const existing = await queryOne<{ id: string }>("SELECT id FROM article_readers WHERE email_key = $1", [key]);
  const name = cleanReaderName(req.name);
  if (!existing && name.length < 2) return { ok: false, error: "Please enter your name." };
  if (!existing && !req.privacy) return { ok: false, error: "Please tick the box to confirm you have read the privacy notice." };

  const last = await queryOne<{ created_at: string }>("SELECT created_at FROM article_reader_codes WHERE email_key = $1 ORDER BY created_at DESC LIMIT 1", [key]);
  if (last && Date.now() - new Date(last.created_at).getTime() < RESEND_WAIT_MS) {
    return { ok: false, error: "A code was just sent. Please wait a few seconds before asking for another." };
  }

  const id = newId();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = new Date();
  await exec("DELETE FROM article_reader_codes WHERE email_key = $1 AND consumed_at IS NULL", [key]);
  await exec(
    "INSERT INTO article_reader_codes (id, email_key, code_hash, pending_name, pending_marketing, pending_article, expires_at, attempts, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8)",
    [id, key, codeHash(id, code), name || null, req.marketing ? 1 : 0, req.article, new Date(now.getTime() + CODE_TTL_MS).toISOString(), now.toISOString()]
  );

  const text = `Your SkillAcademies.ai code is ${code}.\n\nEnter it on the article page to read the full article. It works for 15 minutes. If you didn't ask for it, you can ignore this email.`;
  const html = `
    <div style="font-family: -apple-system, Segoe UI, sans-serif; max-width: 480px; margin: 0 auto; color: #0B1F3B;">
      <p>Your SkillAcademies.ai code is:</p>
      <p style="font-size: 32px; letter-spacing: 8px; font-weight: 700; margin: 20px 0;">${code}</p>
      <p>Enter it on the article page to read the full article. It works for 15 minutes.</p>
      <p style="font-size:13px; color:#6b7280;">If you didn't ask for this, you can ignore this email.</p>
    </div>`;
  const sent = await sendEmail({ to: email, subject: "Your SkillAcademies.ai code to read the article", html, text });
  // As for the sign-up codes: with no mail key outside a live deployment, sendEmail has saved the message to a temporary file the tests read.
  const noKeyOutsideLive = !sent.ok && !process.env.RESEND_API_KEY && (process.env.NODE_ENV !== "production" || process.env.SIGNUP_CODE_WITHOUT_MAIL === "1");
  if (!sent.ok && !noKeyOutsideLive) {
    await exec("DELETE FROM article_reader_codes WHERE id = $1", [id]);
    return { ok: false, error: "We couldn't send the email just now. Please check the address and try again in a minute." };
  }
  return { ok: true, existing: !!existing };
}

export type ConfirmResult = { ok: true; reader: ArticleReader; marketing: boolean } | { ok: false; error: string };

/** Checks the code; on success creates the reader (first time) or finds them, and returns them. The caller sets the cookie. */
export async function confirmReaderCode(rawEmail: string, rawCode: string): Promise<ConfirmResult> {
  const email = normaliseEmail(rawEmail);
  const key = readerEmailKey(email);
  const code = rawCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "Please enter the 6-digit code from the email." };

  const row = await queryOne<{ id: string; code_hash: string; pending_name: string | null; pending_marketing: number; pending_article: string | null; expires_at: string; attempts: number }>(
    "SELECT * FROM article_reader_codes WHERE email_key = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1", [key]);
  if (!row) return { ok: false, error: "No code is waiting for this address. Please ask for a new one." };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: "That code has expired. Please ask for a new one." };
  if (row.attempts >= MAX_WRONG_CODES) return { ok: false, error: "Too many wrong codes. Please ask for a new one." };
  if (!safeEqual(row.code_hash, codeHash(row.id, code))) {
    await exec("UPDATE article_reader_codes SET attempts = attempts + 1 WHERE id = $1", [row.id]);
    const left = MAX_WRONG_CODES - (row.attempts + 1);
    return { ok: false, error: left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. Please ask for a new one." };
  }
  // The code is spent as it is accepted, so it cannot be used twice.
  const claimed = await queryOne<{ id: string }>("UPDATE article_reader_codes SET consumed_at = $1 WHERE id = $2 AND consumed_at IS NULL RETURNING id", [nowIso(), row.id]);
  if (!claimed) return { ok: false, error: "That code has already been used. Please ask for a new one." };

  let reader = await queryOne<ArticleReader>("SELECT id, name, email, first_article, marketing_consent_at, privacy_ack_at, created_at, last_seen_at FROM article_readers WHERE email_key = $1", [key]);
  const now = nowIso();
  if (!reader) {
    const name = cleanReaderName(row.pending_name);
    if (name.length < 2) return { ok: false, error: "Please enter your name and ask for a new code." };
    const id = newId();
    await exec(
      "INSERT INTO article_readers (id, name, email, email_key, first_article, marketing_consent_at, privacy_ack_at, created_at, last_seen_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)",
      [id, name, email, key, row.pending_article, row.pending_marketing ? now : null, now, now]
    );
    reader = (await queryOne<ArticleReader>("SELECT id, name, email, first_article, marketing_consent_at, privacy_ack_at, created_at, last_seen_at FROM article_readers WHERE id = $1", [id]))!;
  } else {
    // Someone who ticked the optional box this time is recorded as having agreed; an earlier agreement is never removed here.
    await exec("UPDATE article_readers SET last_seen_at = $1, marketing_consent_at = COALESCE(marketing_consent_at, $2) WHERE id = $3", [now, row.pending_marketing ? now : null, reader.id]);
  }
  return { ok: true, reader, marketing: !!row.pending_marketing };
}

// ---- the cookie ------------------------------------------------------------------------------------------------------------------------

export async function setReaderCookie(readerId: string): Promise<void> {
  const store = await cookies();
  store.set(READER_COOKIE, `${readerId}.${cookieSignature(readerId)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * READER_COOKIE_DAYS,
  });
}

export async function clearReaderCookie(): Promise<void> {
  (await cookies()).delete(READER_COOKIE);
}

/** The registered reader making this request, or null. The cookie must be genuine and the reader must still exist. */
export async function currentReader(): Promise<ArticleReader | null> {
  const raw = (await cookies()).get(READER_COOKIE)?.value;
  if (!raw) return null;
  const [id, sig] = raw.split(".");
  if (!id || !sig || !safeEqual(sig, cookieSignature(id))) return null;
  return (await queryOne<ArticleReader>("SELECT id, name, email, first_article, marketing_consent_at, privacy_ack_at, created_at, last_seen_at FROM article_readers WHERE id = $1", [id])) ?? null;
}

// ---- Super Admin -----------------------------------------------------------------------------------------------------------------------

export const ArticleReaders = {
  list: () => queryAll<ArticleReader>("SELECT id, name, email, first_article, marketing_consent_at, privacy_ack_at, created_at, last_seen_at FROM article_readers ORDER BY created_at DESC LIMIT 5000"),
  count: async () => (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM article_readers"))?.n ?? 0,
  remove: (id: string) => exec("DELETE FROM article_readers WHERE id = $1", [id]),
};

/** CSV for the lead list. A cell that starts with = + - or @ gets a leading apostrophe so a spreadsheet never runs it as a formula. */
export function readersCsv(rows: ArticleReader[]): string {
  const cell = (v: string | null | undefined) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Name", "Email", "Registered", "First article", "Agreed to hear about new articles", "Last seen"];
  return [head.join(","), ...rows.map((r) => [r.name, r.email, r.created_at, r.first_article, r.marketing_consent_at ? "yes" : "no", r.last_seen_at].map(cell).join(","))].join("\r\n") + "\r\n";
}
