import { createHmac, timingSafeEqual } from "node:crypto";
import { authSecret } from "@/lib/secret";

// The unsubscribe link in academy emails: /a/<slug>/unsubscribe?u=<user id>&t=<signature>. The signature is a keyed hash of the
// user id, so only the person who received the email can use it, and it never expires (people unsubscribe from old emails).
export function unsubscribeToken(userId: string): string {
  return createHmac("sha256", authSecret()).update(`unsubscribe|${userId}`).digest("hex").slice(0, 32);
}

export function validUnsubscribeToken(userId: string, token: string): boolean {
  const a = Buffer.from(unsubscribeToken(userId));
  const b = Buffer.from(String(token || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}
