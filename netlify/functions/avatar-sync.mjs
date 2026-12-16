// Netlify scheduled function: every minute, ask the site to move real-human avatar renders along (submit queued ones, collect finished
// ones) and to close live conversations that were left open. It only makes an authenticated request; the work happens in
// app/api/avatar-sync. Does nothing visible unless the avatar service is connected (ANAM_API_KEY).
import { createHmac } from "node:crypto";

function token() {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET;
  const secret = process.env.AUTH_SECRET || "skillsacademy-dev-secret-change-me-in-production";
  return createHmac("sha256", secret).update("archive-cancelled-academies").digest("hex");
}

export default async function handler() {
  const base = process.env.ARCHIVE_CRON_BASE_URL || process.env.URL || process.env.DEPLOY_PRIME_URL;
  if (!base) {
    console.error("[avatar-sync] no site URL available (URL / DEPLOY_PRIME_URL).");
    return;
  }
  const res = await fetch(`${base.replace(/\/$/, "")}/api/avatar-sync`, { method: "POST", headers: { authorization: `Bearer ${token()}` } });
  if (!res.ok) console.log(`[avatar-sync] ${res.status} ${await res.text()}`);
}

export const config = { schedule: "* * * * *" };
