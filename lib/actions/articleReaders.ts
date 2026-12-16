"use server";

import { redirect } from "next/navigation";
import { bucketKey, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";
import { articleBySlug } from "@/lib/siteArticles";
import { addConfirmedSubscriber } from "@/lib/newsletter";
import { clearReaderCookie, confirmReaderCode, normaliseEmail, sendReaderCode, setReaderCookie } from "@/lib/articleReaders";

export interface GateState {
  step?: "code";
  email?: string;
  error?: string;
  info?: string;
}

const articlePath = (slug: unknown) => {
  const s = String(slug ?? "");
  return articleBySlug(s) ? `/insights/${s}` : "/insights";
};

/** Step 1: name, email and the privacy box. Emails a code. */
export async function requestReaderCode(_prev: GateState | undefined, formData: FormData): Promise<GateState> {
  const email = normaliseEmail(String(formData.get("email") ?? ""));
  const slug = String(formData.get("article") ?? "");
  const ip = await clientIp();
  const byAddress = bucketKey("reader-code-email", email);
  const byVisitor = bucketKey("reader-code-ip", ip);
  const limited = (await isLimited(byAddress, 5, 3600)) || (await isLimited(byVisitor, 20, 3600));
  const r = await sendReaderCode({
    email,
    name: String(formData.get("name") ?? ""),
    marketing: formData.get("marketing") === "on",
    privacy: formData.get("privacy") === "on",
    article: articleBySlug(slug) ? slug : null,
    limited,
  });
  if (!r.ok) return { error: r.error, email };
  await recordAttempt(byAddress);
  await recordAttempt(byVisitor);
  return { step: "code", email, info: "We have emailed you a 6-digit code. It works for 15 minutes." };
}

/** Step 2: the code. On success the visitor is registered, a cookie is set and the article reloads in full. */
export async function confirmReaderRegistration(_prev: GateState | undefined, formData: FormData): Promise<GateState> {
  const email = normaliseEmail(String(formData.get("email") ?? ""));
  const ip = await clientIp();
  const wrong = bucketKey("reader-confirm-ip", ip);
  if (await isLimited(wrong, 30, 3600)) return { step: "code", email, error: "Too many attempts. Please try again in an hour." };
  const r = await confirmReaderCode(email, String(formData.get("code") ?? ""));
  if (!r.ok) {
    await recordAttempt(wrong);
    return { step: "code", email, error: r.error };
  }
  // The optional box they ticked on the form: their address has just been confirmed by the code, so they join the newsletter as confirmed.
  if (r.marketing) await addConfirmedSubscriber(r.reader.email, r.reader.name, "Article registration");
  await setReaderCookie(r.reader.id);
  redirect(articlePath(formData.get("article")));
}

/** "Not you?": forget this browser. The registration itself stays. */
export async function forgetReader(formData: FormData): Promise<void> {
  await clearReaderCookie();
  redirect(articlePath(formData.get("article")));
}
