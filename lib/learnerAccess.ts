import { queryOne } from "@/lib/db";
import type { SessionPayload } from "@/lib/auth";

// A learner who created their own account (self-registration) must prove they own the email address before they can use
// any course or module. Learners an admin added, and learners from before this rule, are not affected: only accounts flagged
// `self_registered` that have no `email_verified_at` yet are held back.
// "Free to go" answers are remembered for a few minutes per server instance: an account never becomes unverified again
// (a verified address stays verified), so this saves a database round trip on every learner page and API call. A "must
// verify" answer is never remembered, so the moment the learner clicks the emailed link they are let in.
const FREE_TTL_MS = 5 * 60_000;
const freeCache = new Map<string, number>();

export async function learnerMustVerify(session: Pick<SessionPayload, "role" | "userId">): Promise<boolean> {
  if (session.role !== "LEARNER") return false;
  const hit = freeCache.get(session.userId);
  if (hit && hit > Date.now()) return false;
  const row = await queryOne<{ self_registered: number; email_verified_at: string | null }>(
    "SELECT self_registered, email_verified_at FROM users WHERE id = $1",
    [session.userId]
  );
  const must = !!row && Number(row.self_registered) === 1 && !row.email_verified_at;
  if (!must && row) {
    if (freeCache.size > 5000) freeCache.clear();
    freeCache.set(session.userId, Date.now() + FREE_TTL_MS);
  }
  return must;
}

/** Where a held-back learner is sent: the page that tells them to check their inbox. */
export const verifyNeededPath = (slug: string) => `/a/${slug}/verify-email?needed=1`;

export const VERIFY_NEEDED_JSON = { error: "Please verify your email address first. Open the link we emailed you." } as const;
