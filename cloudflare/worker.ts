// Cloudflare Worker entry point: the Next.js app built by OpenNext, plus the scheduled jobs that were
// Netlify scheduled functions (netlify/functions/*.mjs). Each job only makes an authenticated request to
// one of the app's own routes, exactly as before; the work itself still happens in app/api/....
// The schedules are the "triggers.crons" list in wrangler.jsonc and must match CRON_JOBS below.
import { createHmac } from "node:crypto";
// @ts-ignore `.open-next/worker.js` is generated at build time by `opennextjs-cloudflare build`
import { default as nextHandler } from "../.open-next/worker.js";

interface Env {
  CRON_SECRET?: string;
  AUTH_SECRET?: string;
  KEEP_WARM?: string;
  /** The public address of the site, e.g. https://skillacademies.ai. The weekly digest builds its links from it. */
  SITE_URL?: string;
  WORKER_SELF_REFERENCE: { fetch: typeof fetch };
  [key: string]: unknown;
}

// Same token the routes check (see the old netlify/functions/*.mjs and app/api/cron/*).
function cronToken(env: Env): string {
  if (env.CRON_SECRET) return env.CRON_SECRET;
  const secret = env.AUTH_SECRET || "skillsacademy-dev-secret-change-me-in-production";
  return createHmac("sha256", secret).update("archive-cancelled-academies").digest("hex");
}

type Job = { name: string; path: string; method: "GET" | "POST"; authed: boolean; enabled?: (env: Env) => boolean };

const CRON_JOBS: Record<string, Job> = {
  // every minute: move avatar renders along and close abandoned live conversations
  "* * * * *": { name: "avatar-sync", path: "/api/avatar-sync", method: "POST", authed: true },
  // hourly: archive academies cancelled more than 24 hours ago
  "0 * * * *": { name: "archive-cancelled", path: "/api/cron/archive-cancelled", method: "POST", authed: true },
  // Mondays 08:00 UTC: weekly engagement email to academy admins
  "0 8 * * 1": { name: "weekly-digest", path: "/api/cron/weekly-digest", method: "POST", authed: true },
  // every 4 minutes, only with KEEP_WARM=on: keeps the database awake
  "*/4 * * * *": {
    name: "keep-warm",
    path: "/api/warm",
    method: "GET",
    authed: false,
    enabled: (env) => String(env.KEEP_WARM || "").toLowerCase() === "on",
  },
};

async function runJob(job: Job, env: Env): Promise<void> {
  if (job.enabled && !job.enabled(env)) return;
  const headers: Record<string, string> = { "user-agent": `skillsacademy-cron-${job.name}` };
  if (job.authed) headers.authorization = `Bearer ${cronToken(env)}`;
  // Through the service binding to this same Worker, so it never leaves Cloudflare. The address still
  // names the public site, because routes such as the weekly digest build their links from it.
  const base = (env.SITE_URL || "https://skillacademies.ai").replace(/\/$/, "");
  const res = await env.WORKER_SELF_REFERENCE.fetch(`${base}${job.path}`, { method: job.method, headers });
  const body = await res.text();
  if (!res.ok || job.name !== "avatar-sync") console.log(`[${job.name}] ${res.status} ${body.slice(0, 500)}`);
}

export default {
  fetch: nextHandler.fetch,
  async scheduled(event: { cron: string }, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const job = CRON_JOBS[event.cron];
    if (!job) {
      console.error(`[cron] no job for schedule "${event.cron}"`);
      return;
    }
    ctx.waitUntil(runJob(job, env));
  },
};

// @ts-ignore generated at build time
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";
