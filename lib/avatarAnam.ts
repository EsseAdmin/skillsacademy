// Keeps the hosted avatar service's renders moving: submits queued jobs, checks the ones in flight, and finishes them. It is called
// from the studio's status poll and from a scheduled function every minute (app/api/avatar-sync), so a render completes even when
// nobody has the studio open. Safe to call from several places at once: a job is claimed atomically before it is submitted, and the
// provider's idempotency key means a repeated submit returns the same video.
import { queryAll, exec, nowIso } from "@/lib/db";
import { Anam, AnamError, anamConfigured, type AnamVideo } from "@/lib/anamApi";
import { Jobs, type JobRow } from "@/lib/avatarStore";
import { ANAM_RENDER_TIMEOUT_MS, anamScript, estimateSceneTimes, readScenes } from "@/lib/avatarRules";

const SUBMIT_RETRY_WINDOW_MS = 60 * 60_000;
/** A claimed job with no provider id that has sat this long was interrupted between claiming and submitting. */
const ORPHAN_CLAIM_MS = 2 * 60_000;

const stageFor = (v: AnamVideo): { pct: number; stage: string } =>
  v.status === "pending" ? { pct: 5, stage: "waiting to start" }
  : v.status === "running" ? { pct: 40, stage: "rendering the video" }
  : { pct: 90, stage: "finishing the video" };

async function setStage(id: string, stage: string, pct?: number) {
  await exec("UPDATE avatar_jobs SET stage = $1, progress = COALESCE($2, progress), heartbeat_at = $3 WHERE id = $4 AND status IN ('queued','claimed')", [stage, pct ?? null, nowIso(), id]);
}

async function submit(job: JobRow): Promise<void> {
  // claim it (only one caller wins)
  const won = await queryAll<{ id: string }>(
    "UPDATE avatar_jobs SET status = 'claimed', attempts = attempts + 1, claimed_at = $1, heartbeat_at = $1, progress = 2, stage = 'sending to the avatar service', error = NULL WHERE id = $2 AND status = 'queued' AND provider = 'anam' RETURNING id",
    [nowIso(), job.id]
  );
  if (!won.length) return;
  const requeue = (stage: string, error: string | null = null) =>
    exec("UPDATE avatar_jobs SET status = 'queued', attempts = GREATEST(attempts - 1, 0), provider_ref = NULL, progress = 0, stage = $1, error = $2 WHERE id = $3", [stage, error, job.id]);
  try {
    const v = await Anam.createVideo({
      script: anamScript(readScenes(job.scenes_json)),
      avatarId: job.provider_avatar ?? "",
      voiceId: job.provider_voice ?? "",
      languageCode: job.language,
      idempotencyKey: job.id,
      metadata: { jobId: job.id },
    });
    await exec("UPDATE avatar_jobs SET provider_ref = $1, stage = $2, progress = $3 WHERE id = $4", [v.id, stageFor(v).stage, stageFor(v).pct, job.id]);
  } catch (e) {
    const err = e instanceof AnamError ? e : new AnamError("The avatar service failed.", 0);
    const tooOld = Date.now() - Date.parse(job.created_at) > SUBMIT_RETRY_WINDOW_MS;
    if (err.busy && !tooOld) return void (await requeue("waiting for a free slot"));
    if (err.transient && !tooOld) return void (await requeue("waiting to retry", err.message));
    await Jobs.failRemote(job.id, err.status === 401 || err.status === 403 ? "The avatar service rejected the platform's key. Ask the platform owner to check it." : err.message);
  }
}

/** The finished video's size, when the provider tells us (the player doesn't need it; it just saves a probe later). */
async function videoBytes(url: string | null | undefined): Promise<number | null> {
  if (!url) return null;
  try {
    const r = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) });
    const n = Number(r.headers.get("content-length"));
    return r.ok && Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

async function check(job: JobRow): Promise<void> {
  if (!job.provider_ref) {
    if (Date.now() - Date.parse(job.claimed_at ?? job.created_at) > ORPHAN_CLAIM_MS) {
      await exec("UPDATE avatar_jobs SET status = 'queued', stage = 'waiting to retry', progress = 0 WHERE id = $1 AND status = 'claimed' AND provider_ref IS NULL", [job.id]);
    }
    return;
  }
  if (Date.now() - Date.parse(job.claimed_at ?? job.created_at) > ANAM_RENDER_TIMEOUT_MS) {
    await Anam.cancelVideo(job.provider_ref);
    return Jobs.failRemote(job.id, "The video took too long to render. Try again.");
  }
  let v: AnamVideo;
  try {
    v = await Anam.getVideo(job.provider_ref);
  } catch (e) {
    if (e instanceof AnamError && e.status === 404) return Jobs.failRemote(job.id, "The avatar service lost this video. Try again.");
    return; // a hiccup: look again next time
  }
  if (v.status === "completed") {
    const scenes = readScenes(job.scenes_json);
    const duration = Math.max(1, Math.ceil(Number(v.durationSeconds) || job.est_seconds || 1));
    const bytes = await videoBytes(v.content?.url);
    const done = await Jobs.completeRemote(job.id, { duration, bytes, sceneTimes: estimateSceneTimes(scenes, duration) });
    if (!done) return;
  } else if (v.status === "failed" || v.status === "cancelled") {
    await Jobs.failRemote(job.id, v.status === "cancelled" ? "The render was cancelled." : v.failure?.message || "The avatar service couldn't make this video.");
  } else {
    const s = stageFor(v);
    await setStage(job.id, s.stage, s.pct);
  }
}

/** One pass over the hosted renders in flight. Returns how many it looked at. */
export async function advanceAnamJobs(limit = 20, onlyJobId?: string | null): Promise<number> {
  if (!anamConfigured()) return 0;
  const jobs = onlyJobId
    ? await queryAll<JobRow>("SELECT * FROM avatar_jobs WHERE id = $1 AND provider = 'anam' AND status IN ('queued','claimed')", [onlyJobId])
    : await queryAll<JobRow>("SELECT * FROM avatar_jobs WHERE provider = 'anam' AND status IN ('queued','claimed') ORDER BY created_at LIMIT $1", [limit]);
  for (const j of jobs) {
    try {
      if (j.status === "queued") await submit(j);
      else await check(j);
    } catch (e) {
      console.error("[avatar] sync failed for a job:", e instanceof Error ? e.message : "unknown");
    }
  }
  return jobs.length;
}
