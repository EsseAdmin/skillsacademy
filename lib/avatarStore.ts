// Database side of the avatar studio: the render engine's record, presenters, sessions, the render queue, the stored video
// pieces and the monthly avatar-minutes ledger. Pure rules live in lib/avatarRules.ts; orchestration in lib/avatarService.ts.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";
import { Academies, Plans } from "@/lib/queries";
import { monthStartIso, nextMonthStartIso } from "@/lib/aiUsage";
import { takeTopup, topupBalance } from "@/lib/topups";
import { saveFile, readFile, deleteFile } from "@/lib/storage";
import {
  avatarMinutesForAcademy, cleanName, cleanTitle, cleanVoiceId, cleanVoices, engineOnline, readScenes, readSceneTimes,
  ANSWER_KEEP_DAYS, MAX_ATTEMPTS, STALE_CLAIM_MS, type EngineVoice, type JobStatus, type Scene, type SceneTime,
} from "@/lib/avatarRules";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** What a video was made from: the words, the face and the voice. If any of them change, the finished video is out of date. */
export function scriptHash(scenes: Scene[], photoId: string, voice: string): string {
  return sha(JSON.stringify({ s: scenes.map((x) => [x.title, x.text]), p: photoId, v: voice })).slice(0, 32);
}

// ---------- the render engine ----------
export interface EngineRow {
  id: string;
  token_hash: string | null;
  token_created_at: string | null;
  last_seen_at: string | null;
  worker_name: string | null;
  worker_version: string | null;
  engine_name: string | null;
  voices_json: string | null;
  max_seconds: number | null;
}
const ENGINE_ID = "main";

export const Engine = {
  async get(): Promise<EngineRow | undefined> {
    return queryOne<EngineRow>("SELECT * FROM avatar_engine WHERE id = $1", [ENGINE_ID]);
  },
  /** Makes a new worker token (the old one stops working). The plain token is returned once; only its hash is kept. */
  async newToken(): Promise<string> {
    const token = "sa_avw_" + randomBytes(24).toString("hex");
    await exec(
      `INSERT INTO avatar_engine (id, token_hash, token_created_at) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET token_hash = excluded.token_hash, token_created_at = excluded.token_created_at`,
      [ENGINE_ID, sha(token), nowIso()]
    );
    return token;
  },
  async revoke(): Promise<void> {
    await exec("UPDATE avatar_engine SET token_hash = NULL WHERE id = $1", [ENGINE_ID]);
  },
  async tokenOk(token: string): Promise<boolean> {
    if (!/^sa_avw_[0-9a-f]{48}$/.test(token)) return false;
    const row = await Engine.get();
    if (!row?.token_hash) return false;
    const a = Buffer.from(sha(token)), b = Buffer.from(row.token_hash);
    return a.length === b.length && timingSafeEqual(a, b);
  },
  async seen(info: { worker?: unknown; version?: unknown; engine?: unknown; voices?: unknown; maxSeconds?: unknown }): Promise<void> {
    const one = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n) || null;
    const max = Math.trunc(Number(info.maxSeconds));
    const voices = info.voices === undefined ? null : JSON.stringify(cleanVoices(info.voices));
    await exec(
      `UPDATE avatar_engine SET last_seen_at = $1, worker_name = COALESCE($2, worker_name), worker_version = COALESCE($3, worker_version),
         engine_name = COALESCE($4, engine_name), voices_json = COALESCE($5, voices_json), max_seconds = COALESCE($6, max_seconds) WHERE id = $7`,
      [nowIso(), one(info.worker, 60), one(info.version, 30), one(info.engine, 80), voices, Number.isFinite(max) && max > 0 ? Math.min(max, 7200) : null, ENGINE_ID]
    );
  },
  voices(row: EngineRow | undefined): EngineVoice[] {
    try {
      return row?.voices_json ? cleanVoices(JSON.parse(row.voices_json)) : [];
    } catch {
      return [];
    }
  },
  /** "never" = no worker has ever asked for work; "offline" = not for a while; "online". */
  status(row: EngineRow | undefined): "never" | "offline" | "online" {
    if (!row?.last_seen_at) return "never";
    return engineOnline(row.last_seen_at) ? "online" : "offline";
  },
};

// ---------- presenters ----------
export interface PresenterRow {
  id: string;
  academy_id: string;
  name: string;
  photo_id: string;
  voice: string;
  /** Set when this presenter is one of the platform's library avatars (then photo_id is empty). */
  library_id: string | null;
  created_by: string | null;
  created_at: string;
}
/** What a presenter's video is made from, apart from the words: its photo, or its library avatar. */
export const presenterLook = (p: Pick<PresenterRow, "photo_id" | "library_id">) => (p.library_id ? `lib:${p.library_id}` : p.photo_id);
export const Presenters = {
  async byId(id: string): Promise<PresenterRow | undefined> {
    return queryOne<PresenterRow>("SELECT * FROM avatar_presenters WHERE id = $1", [id]);
  },
  async list(academyId: string): Promise<PresenterRow[]> {
    return queryAll<PresenterRow>("SELECT * FROM avatar_presenters WHERE academy_id = $1 ORDER BY created_at", [academyId]);
  },
  async count(academyId: string): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_presenters WHERE academy_id = $1", [academyId]))?.n ?? 0;
  },
  /** The academy's presenter for one library avatar: the existing one, or a new one named after the avatar. (Academies pick avatars; this keeps the presenter rows behind the scenes.) */
  async forAvatar(academyId: string, avatar: { id: string; name: string }, createdBy: string | null): Promise<PresenterRow> {
    const have = await queryOne<PresenterRow>("SELECT * FROM avatar_presenters WHERE academy_id = $1 AND library_id = $2 ORDER BY created_at LIMIT 1", [academyId, avatar.id]);
    if (have) return have;
    return Presenters.create({ academyId, name: avatar.name, photoId: "", voice: "", libraryId: avatar.id, createdBy });
  },
  async create(p: { academyId: string; name: string; photoId: string; voice: string; libraryId?: string | null; createdBy: string | null }): Promise<PresenterRow> {
    const id = newId();
    await exec("INSERT INTO avatar_presenters (id, academy_id, name, photo_id, voice, library_id, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [
      id, p.academyId, cleanName(p.name), p.photoId, cleanVoiceId(p.voice), p.libraryId ?? null, p.createdBy, nowIso(),
    ]);
    return (await Presenters.byId(id))!;
  },
  async update(id: string, p: { name: string; photoId: string; voice: string; libraryId?: string | null }): Promise<void> {
    await exec("UPDATE avatar_presenters SET name = $1, photo_id = $2, voice = $3, library_id = $4 WHERE id = $5", [cleanName(p.name), p.photoId, cleanVoiceId(p.voice), p.libraryId ?? null, id]);
  },
  /** Sessions and courses that used this presenter keep their video but have no presenter until someone picks another. */
  async remove(id: string): Promise<void> {
    await exec("UPDATE avatar_sessions SET presenter_id = NULL WHERE presenter_id = $1", [id]);
    await exec("UPDATE avatar_course_settings SET presenter_id = NULL, qa_enabled = 0 WHERE presenter_id = $1", [id]);
    await exec("DELETE FROM avatar_presenters WHERE id = $1", [id]);
  },
};

// ---------- jobs ----------
export interface JobRow {
  id: string;
  academy_id: string;
  kind: "session" | "answer";
  session_id: string | null;
  course_id: string | null;
  user_id: string | null;
  question: string | null;
  scenes_json: string;
  script_hash: string;
  photo_id: string;
  voice: string;
  language: string;
  status: JobStatus;
  progress: number;
  stage: string | null;
  attempts: number;
  claimed_at: string | null;
  heartbeat_at: string | null;
  finished_at: string | null;
  error: string | null;
  est_seconds: number;
  provider: "worker" | "anam";
  provider_ref: string | null;
  provider_avatar: string | null;
  provider_voice: string | null;
  duration_seconds: number | null;
  video_bytes: number | null;
  scene_times_json: string | null;
  created_by: string | null;
  created_at: string;
}

const partKey = (jobId: string, idx: number) => `avatar-video/${jobId}/${idx}`;

export const Jobs = {
  async byId(id: string): Promise<JobRow | undefined> {
    const r = await queryOne<JobRow>("SELECT * FROM avatar_jobs WHERE id = $1", [id]);
    return r ? { ...r, video_bytes: r.video_bytes === null ? null : Number(r.video_bytes) } : undefined;
  },
  async create(p: {
    academyId: string; kind: "session" | "answer"; sessionId?: string | null; courseId?: string | null; userId?: string | null; question?: string | null;
    scenes: Scene[]; photoId: string; voice: string; language: string; estSeconds: number; createdBy: string | null;
    provider?: "worker" | "anam"; providerAvatar?: string | null; providerVoice?: string | null;
  }): Promise<JobRow> {
    const id = newId();
    await exec(
      `INSERT INTO avatar_jobs (id, academy_id, kind, session_id, course_id, user_id, question, scenes_json, script_hash, photo_id, voice, language, est_seconds, created_by, created_at, provider, provider_avatar, provider_voice)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [id, p.academyId, p.kind, p.sessionId ?? null, p.courseId ?? null, p.userId ?? null, p.question ?? null, JSON.stringify(p.scenes), scriptHash(p.scenes, p.photoId, p.voice), p.photoId, cleanVoiceId(p.voice), p.language.slice(0, 8), Math.max(0, Math.round(p.estSeconds)), p.createdBy, nowIso(), p.provider ?? "worker", p.providerAvatar ?? null, p.providerVoice ?? null]
    );
    return (await Jobs.byId(id))!;
  },
  /** Puts jobs whose worker went quiet back in the queue (or fails them after too many tries). */
  async reclaimStale(): Promise<void> {
    const cutoff = new Date(Date.now() - STALE_CLAIM_MS).toISOString();
    await exec("UPDATE avatar_jobs SET status = 'queued', stage = NULL, progress = 0 WHERE provider = 'worker' AND status = 'claimed' AND heartbeat_at < $1 AND attempts < $2", [cutoff, MAX_ATTEMPTS]);
    await exec(
      "UPDATE avatar_jobs SET status = 'failed', finished_at = $1, error = 'The render engine stopped responding too many times.' WHERE provider = 'worker' AND status = 'claimed' AND heartbeat_at < $2 AND attempts >= $3",
      [nowIso(), cutoff, MAX_ATTEMPTS]
    );
  },
  /** The next job for the worker: answers to learners first, then the oldest. Atomic, so two workers never get the same one. */
  async claimNext(): Promise<JobRow | undefined> {
    await Jobs.reclaimStale();
    const now = nowIso();
    const r = await queryOne<JobRow>(
      `UPDATE avatar_jobs SET status = 'claimed', attempts = attempts + 1, claimed_at = $1, heartbeat_at = $1, progress = 0, stage = 'starting', error = NULL
       WHERE id = (SELECT id FROM avatar_jobs WHERE provider = 'worker' AND status = 'queued' ORDER BY (kind = 'answer') DESC, created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [now]
    );
    return r ? { ...r, video_bytes: r.video_bytes === null ? null : Number(r.video_bytes) } : undefined;
  },
  async progress(id: string, pct: number, stage: string): Promise<boolean> {
    const p = Math.min(99, Math.max(0, Math.trunc(pct) || 0));
    const rows = await queryAll<{ id: string }>(
      "UPDATE avatar_jobs SET progress = $1, stage = $2, heartbeat_at = $3 WHERE id = $4 AND status = 'claimed' RETURNING id",
      [p, String(stage ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 60) || null, nowIso(), id]
    );
    return rows.length > 0;
  },
  async parts(id: string): Promise<{ idx: number; bytes: number }[]> {
    return queryAll<{ idx: number; bytes: number }>("SELECT idx, bytes FROM avatar_video_parts WHERE job_id = $1 ORDER BY idx", [id]);
  },
  async addPart(id: string, idx: number, data: Buffer): Promise<void> {
    await saveFile(partKey(id, idx), data);
    await exec(
      "INSERT INTO avatar_video_parts (job_id, idx, bytes) VALUES ($1,$2,$3) ON CONFLICT (job_id, idx) DO UPDATE SET bytes = excluded.bytes",
      [id, idx, data.length]
    );
    await exec("UPDATE avatar_jobs SET heartbeat_at = $1 WHERE id = $2", [nowIso(), id]);
  },
  async readPart(id: string, idx: number): Promise<Buffer | null> {
    return readFile(partKey(id, idx));
  },
  /** Removes the stored video (the job's record stays, for the ledger). */
  async dropVideo(id: string): Promise<void> {
    const parts = await Jobs.parts(id);
    for (const p of parts) await deleteFile(partKey(id, p.idx)).catch(() => {});
    await exec("DELETE FROM avatar_video_parts WHERE job_id = $1", [id]);
  },
  async fail(id: string, error: string, retry: boolean): Promise<void> {
    const job = await Jobs.byId(id);
    if (!job || job.status !== "claimed") return;
    const msg = String(error ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 300) || "The render failed.";
    if (retry && job.attempts < MAX_ATTEMPTS) {
      await exec("UPDATE avatar_jobs SET status = 'queued', stage = NULL, progress = 0, error = $1 WHERE id = $2", [msg, id]);
    } else {
      await exec("UPDATE avatar_jobs SET status = 'failed', finished_at = $1, error = $2 WHERE id = $3", [nowIso(), msg, id]);
    }
    await Jobs.dropVideo(id);
  },
  async cancel(id: string): Promise<boolean> {
    const rows = await queryAll<{ id: string }>("UPDATE avatar_jobs SET status = 'cancelled', finished_at = $1 WHERE id = $2 AND status IN ('queued','claimed') RETURNING id", [nowIso(), id]);
    return rows.length > 0;
  },
  /**
   * Marks a render finished once every piece has arrived, links it to its session (replacing the previous video) and books the
   * minutes. Returns an error string if the upload is incomplete.
   */
  async complete(id: string, p: { duration: number; bytes: number; sceneTimes: SceneTime[] }): Promise<{ ok: true } | { ok: false; error: string }> {
    const job = await Jobs.byId(id);
    if (!job) return { ok: false, error: "No such job." };
    if (job.status !== "claimed") return { ok: false, error: `This job is ${job.status}.` };
    const parts = await Jobs.parts(id);
    if (parts.length === 0) return { ok: false, error: "No video was uploaded." };
    if (parts.some((x, i) => x.idx !== i)) return { ok: false, error: "Some pieces of the video are missing." };
    const total = parts.reduce((n, x) => n + x.bytes, 0);
    if (total !== p.bytes) return { ok: false, error: `The pieces add up to ${total} bytes but ${p.bytes} were declared.` };
    const now = nowIso();
    await exec(
      "UPDATE avatar_jobs SET status = 'done', progress = 100, stage = 'done', finished_at = $1, duration_seconds = $2, video_bytes = $3, scene_times_json = $4, error = NULL WHERE id = $5",
      [now, Math.max(1, Math.ceil(p.duration)), total, JSON.stringify(p.sceneTimes), id]
    );
    await bookAvatarSeconds({ academyId: job.academy_id, jobId: id, kind: job.kind, seconds: Math.max(1, Math.ceil(p.duration)), at: now });
    if (job.kind === "session" && job.session_id) {
      const s = await Sessions.byId(job.session_id);
      if (s) {
        const old = s.video_job_id;
        await exec("UPDATE avatar_sessions SET video_job_id = $1, rendered_hash = $2, render_job_id = CASE WHEN render_job_id = $1 THEN NULL ELSE render_job_id END WHERE id = $3", [id, job.script_hash, s.id]);
        if (old && old !== id) await Jobs.dropVideo(old);
      } else {
        // the session was deleted while this rendered: nothing to attach the video to
        await Jobs.dropVideo(id);
      }
    }
    return { ok: true };
  },
  /**
   * A render the provider made (no pieces to check: the video stays on the provider and is streamed from there). Links it to its
   * session, replacing the previous video, and books the minutes. Returns false if the job wasn't in flight.
   */
  async completeRemote(id: string, p: { duration: number; bytes: number | null; sceneTimes: SceneTime[] }): Promise<boolean> {
    const now = nowIso();
    const dur = Math.max(1, Math.ceil(p.duration));
    const rows = await queryAll<JobRow>(
      "UPDATE avatar_jobs SET status = 'done', progress = 100, stage = 'done', finished_at = $1, duration_seconds = $2, video_bytes = $3, scene_times_json = $4, error = NULL WHERE id = $5 AND provider = 'anam' AND status = 'claimed' RETURNING *",
      [now, dur, p.bytes, JSON.stringify(p.sceneTimes), id]
    );
    const job = rows[0];
    if (!job) return false;
    await bookAvatarSeconds({ academyId: job.academy_id, jobId: id, kind: job.kind, seconds: dur, at: now });
    if (job.kind === "session" && job.session_id) {
      const s = await Sessions.byId(job.session_id);
      if (s) {
        const old = s.video_job_id;
        await exec("UPDATE avatar_sessions SET video_job_id = $1, rendered_hash = $2, render_job_id = CASE WHEN render_job_id = $1 THEN NULL ELSE render_job_id END WHERE id = $3", [id, job.script_hash, s.id]);
        // the earlier video is no longer used; its provider copy stays until the provider's own retention ends it
        if (old && old !== id) await Jobs.dropVideo(old);
      }
    }
    return true;
  },
  async failRemote(id: string, error: string): Promise<void> {
    const msg = String(error ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 300) || "The render failed.";
    await exec("UPDATE avatar_jobs SET status = 'failed', finished_at = $1, error = $2 WHERE id = $3 AND provider = 'anam' AND status IN ('queued','claimed')", [nowIso(), msg, id]);
  },
  /** Queued + claimed seconds an academy has already asked for this month (not yet in the ledger). */
  async reservedSeconds(academyId: string): Promise<number> {
    const r = await queryOne<{ s: string }>("SELECT COALESCE(sum(est_seconds),0) AS s FROM avatar_jobs WHERE academy_id = $1 AND status IN ('queued','claimed')", [academyId]);
    return Number(r?.s ?? 0);
  },
  async questionsToday(userId: string): Promise<number> {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_jobs WHERE user_id = $1 AND kind = 'answer' AND created_at >= $2", [userId, since]))?.n ?? 0;
  },
  async queueStats(): Promise<{ queued: number; claimed: number; failed24h: number; done24h: number }> {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const r = await queryOne<Record<string, string>>(
      `SELECT count(*) FILTER (WHERE status='queued') AS queued, count(*) FILTER (WHERE status='claimed') AS claimed,
              count(*) FILTER (WHERE status='failed' AND finished_at >= $1) AS failed, count(*) FILTER (WHERE status='done' AND finished_at >= $1) AS done FROM avatar_jobs`,
      [since]
    );
    return { queued: Number(r?.queued ?? 0), claimed: Number(r?.claimed ?? 0), failed24h: Number(r?.failed ?? 0), done24h: Number(r?.done ?? 0) };
  },
  async recentFailures(limit = 8): Promise<(JobRow & { academy_name: string })[]> {
    return queryAll(`SELECT j.*, a.name AS academy_name FROM avatar_jobs j JOIN academies a ON a.id = j.academy_id WHERE j.status = 'failed' ORDER BY j.finished_at DESC LIMIT $1`, [limit]);
  },
  /** Learner answer clips are kept for ANSWER_KEEP_DAYS and then deleted with their question. */
  async purgeOldAnswers(): Promise<void> {
    const cutoff = new Date(Date.now() - ANSWER_KEEP_DAYS * 86_400_000).toISOString();
    const old = await queryAll<{ id: string }>("SELECT id FROM avatar_jobs WHERE kind = 'answer' AND created_at < $1 LIMIT 100", [cutoff]);
    for (const j of old) await Jobs.dropVideo(j.id);
    if (old.length) await exec("DELETE FROM avatar_jobs WHERE id = ANY($1::text[])", [old.map((j) => j.id)]);
  },
};

// ---------- sessions ----------
export interface SessionRow {
  id: string;
  academy_id: string;
  title: string;
  scenes_json: string;
  presenter_id: string | null;
  course_id: string | null;
  module_id: string | null;
  video_job_id: string | null;
  rendered_hash: string | null;
  render_job_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
export type SessionState = "draft" | "waiting" | "rendering" | "ready" | "failed";
export interface SessionView extends SessionRow {
  scenes: Scene[];
  presenter_name: string | null;
  course_title: string | null;
  module_title: string | null;
  state: SessionState;
  /** A video exists but the words, face or voice have changed since it was made. */
  stale: boolean;
  duration_seconds: number | null;
  scene_times: SceneTime[];
  progress: number;
  stage: string | null;
  error: string | null;
}

const VIEW_SQL = `
  SELECT s.*, p.name AS presenter_name, c.title AS course_title, m.title AS module_title,
         v.duration_seconds AS v_duration, v.scene_times_json AS v_times,
         r.status AS r_status, r.progress AS r_progress, r.stage AS r_stage, r.error AS r_error
  FROM avatar_sessions s
  LEFT JOIN avatar_presenters p ON p.id = s.presenter_id
  LEFT JOIN courses c ON c.id = s.course_id
  LEFT JOIN modules m ON m.id = s.module_id
  LEFT JOIN avatar_jobs v ON v.id = s.video_job_id AND v.status = 'done'
  LEFT JOIN avatar_jobs r ON r.id = s.render_job_id`;

type ViewRow = SessionRow & {
  presenter_name: string | null; course_title: string | null; module_title: string | null;
  v_duration: number | null; v_times: string | null; r_status: string | null; r_progress: number | null; r_stage: string | null; r_error: string | null;
};

function toView(r: ViewRow, currentHash: string | null): SessionView {
  const scenes = readScenes(r.scenes_json);
  const hasVideo = !!r.video_job_id && r.v_duration !== null;
  let state: SessionState = "draft";
  if (r.r_status === "queued") state = "waiting";
  else if (r.r_status === "claimed") state = "rendering";
  else if (hasVideo) state = "ready";
  else if (r.r_status === "failed" || r.r_status === "cancelled") state = "failed";
  return {
    ...r,
    scenes,
    state,
    stale: hasVideo && !!currentHash && currentHash !== r.rendered_hash,
    duration_seconds: hasVideo ? r.v_duration : null,
    scene_times: hasVideo ? readSceneTimes(r.v_times) : [],
    progress: r.r_status === "claimed" ? Number(r.r_progress ?? 0) : 0,
    stage: r.r_status === "claimed" ? r.r_stage : null,
    error: r.r_status === "failed" ? r.r_error : null,
  };
}

async function withHashes(rows: ViewRow[]): Promise<SessionView[]> {
  const presenters = new Map<string, PresenterRow>();
  const out: SessionView[] = [];
  for (const r of rows) {
    let hash: string | null = null;
    if (r.presenter_id) {
      let pr = presenters.get(r.presenter_id);
      if (!pr) {
        pr = await Presenters.byId(r.presenter_id);
        if (pr) presenters.set(pr.id, pr);
      }
      if (pr) hash = scriptHash(readScenes(r.scenes_json), presenterLook(pr), pr.voice);
    }
    out.push(toView(r, hash));
  }
  return out;
}

export const Sessions = {
  async byId(id: string): Promise<SessionRow | undefined> {
    return queryOne<SessionRow>("SELECT * FROM avatar_sessions WHERE id = $1", [id]);
  },
  async view(id: string): Promise<SessionView | undefined> {
    const rows = await queryAll<ViewRow>(`${VIEW_SQL} WHERE s.id = $1`, [id]);
    return (await withHashes(rows))[0];
  },
  async list(academyId: string): Promise<SessionView[]> {
    return withHashes(await queryAll<ViewRow>(`${VIEW_SQL} WHERE s.academy_id = $1 ORDER BY s.updated_at DESC LIMIT 300`, [academyId]));
  },
  /** Every session on one course (the Digital Tutor course page), newest first. */
  async listForCourse(courseId: string): Promise<SessionView[]> {
    return withHashes(await queryAll<ViewRow>(`${VIEW_SQL} WHERE s.course_id = $1 ORDER BY s.updated_at DESC`, [courseId]));
  },
  /** Gives every session on a course the same presenter (their videos then show "changed since rendered" until rendered again). */
  async setPresenterForCourse(courseId: string, presenterId: string): Promise<void> {
    await exec("UPDATE avatar_sessions SET presenter_id = $1, updated_at = $2 WHERE course_id = $3 AND presenter_id IS DISTINCT FROM $1", [presenterId, nowIso(), courseId]);
  },
  /** Ready sessions on a course's modules (learner view): one per module, the newest. */
  async readyForCourse(courseId: string): Promise<SessionView[]> {
    const rows = await queryAll<ViewRow>(`${VIEW_SQL} WHERE s.course_id = $1 AND s.video_job_id IS NOT NULL ORDER BY s.updated_at DESC`, [courseId]);
    return (await withHashes(rows)).filter((s) => s.state === "ready" || (s.duration_seconds !== null && s.state !== "draft"));
  },
  async create(p: { academyId: string; title: string; scenes: Scene[]; presenterId: string | null; courseId: string | null; moduleId: string | null; createdBy: string | null }): Promise<SessionRow> {
    const id = newId();
    const now = nowIso();
    await exec(
      `INSERT INTO avatar_sessions (id, academy_id, title, scenes_json, presenter_id, course_id, module_id, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
      [id, p.academyId, cleanTitle(p.title), JSON.stringify(p.scenes), p.presenterId, p.courseId, p.moduleId, p.createdBy, now]
    );
    return (await Sessions.byId(id))!;
  },
  async update(id: string, p: { title: string; scenes: Scene[]; presenterId: string | null; courseId: string | null; moduleId: string | null }): Promise<void> {
    await exec("UPDATE avatar_sessions SET title = $1, scenes_json = $2, presenter_id = $3, course_id = $4, module_id = $5, updated_at = $6 WHERE id = $7", [
      cleanTitle(p.title), JSON.stringify(p.scenes), p.presenterId, p.courseId, p.moduleId, nowIso(), id,
    ]);
  },
  async setRenderJob(id: string, jobId: string | null): Promise<void> {
    await exec("UPDATE avatar_sessions SET render_job_id = $1 WHERE id = $2", [jobId, id]);
  },
  async remove(id: string): Promise<void> {
    const jobs = await queryAll<{ id: string }>("SELECT id FROM avatar_jobs WHERE session_id = $1", [id]);
    for (const j of jobs) await Jobs.dropVideo(j.id);
    await exec("DELETE FROM avatar_jobs WHERE session_id = $1 AND status IN ('queued','claimed')", [id]);
    await exec("UPDATE avatar_jobs SET session_id = NULL WHERE session_id = $1", [id]);
    await exec("DELETE FROM avatar_sessions WHERE id = $1", [id]);
  },
};

// ---------- per course ----------
export interface CourseAvatarRow {
  course_id: string;
  academy_id: string;
  presenter_id: string | null;
  qa_enabled: number;
  updated_at: string;
}
export const CourseAvatar = {
  async get(courseId: string): Promise<CourseAvatarRow | undefined> {
    return queryOne<CourseAvatarRow>("SELECT * FROM avatar_course_settings WHERE course_id = $1", [courseId]);
  },
  async save(courseId: string, academyId: string, presenterId: string | null, qa: boolean): Promise<void> {
    await exec(
      `INSERT INTO avatar_course_settings (course_id, academy_id, presenter_id, qa_enabled, updated_at) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (course_id) DO UPDATE SET presenter_id = excluded.presenter_id, qa_enabled = excluded.qa_enabled, updated_at = excluded.updated_at`,
      [courseId, academyId, presenterId, qa && presenterId ? 1 : 0, nowIso()]
    );
  },
  async listForAcademy(academyId: string): Promise<CourseAvatarRow[]> {
    return queryAll<CourseAvatarRow>("SELECT * FROM avatar_course_settings WHERE academy_id = $1", [academyId]);
  },
};

// ---------- the allowance ----------
export interface AvatarAllowance {
  limitMinutes: number;
  /** Top-up credit still available, in seconds (bought, never expires; used only after the monthly allowance). */
  topupSeconds: number;
  usedSeconds: number;
  reservedSeconds: number;
  remainingSeconds: number;
  resetsAt: string;
}
export async function avatarAllowance(academyId: string): Promise<AvatarAllowance> {
  const academy = await Academies.byId(academyId);
  const plan = academy ? await Plans.byId(academy.plan_id) : undefined;
  const limitMinutes = avatarMinutesForAcademy(academy, plan);
  const row = await queryOne<{ s: string }>("SELECT COALESCE(sum(seconds), 0) AS s FROM avatar_usage WHERE academy_id = $1 AND created_at >= $2", [academyId, monthStartIso()]);
  const usedSeconds = Number(row?.s ?? 0);
  const reservedSeconds = (await Jobs.reservedSeconds(academyId)) + (await Live.reservedSeconds(academyId));
  const topupSeconds = await topupBalance(academyId, "avatar");
  // Minutes beyond the month's allowance were already taken off the top-up credit when they were booked, so they are not subtracted twice.
  const monthLeft = Math.max(0, limitMinutes * 60 - usedSeconds);
  return { limitMinutes, topupSeconds, usedSeconds, reservedSeconds, remainingSeconds: Math.max(0, monthLeft + topupSeconds - reservedSeconds), resetsAt: nextMonthStartIso() };
}

/**
 * Books avatar seconds against an academy. The month's allowance is used first; whatever goes beyond it is taken from the
 * academy's top-up credit (as far as it goes). Every place that records avatar time goes through here.
 */
export async function bookAvatarSeconds(p: { academyId: string; jobId: string; kind: string; seconds: number; at?: string }): Promise<void> {
  const academy = await Academies.byId(p.academyId);
  const plan = academy ? await Plans.byId(academy.plan_id) : undefined;
  const limitSeconds = avatarMinutesForAcademy(academy, plan) * 60;
  const before = await queryOne<{ s: string }>("SELECT COALESCE(sum(seconds), 0) AS s FROM avatar_usage WHERE academy_id = $1 AND created_at >= $2", [p.academyId, monthStartIso()]);
  const over = Math.max(0, Number(before?.s ?? 0) + p.seconds - Math.max(Number(before?.s ?? 0), limitSeconds));
  await exec("INSERT INTO avatar_usage (id, academy_id, job_id, kind, seconds, created_at) VALUES ($1,$2,$3,$4,$5,$6)", [newId(), p.academyId, p.jobId, p.kind, p.seconds, p.at ?? nowIso()]);
  if (over > 0) await takeTopup(p.academyId, "avatar", over);
}

/** Avatar seconds rendered this month by every academy (Super Admin overview). */
export async function avatarUsageByAcademy(): Promise<{ academy_id: string; seconds: number }[]> {
  const rows = await queryAll<{ academy_id: string; s: string }>("SELECT academy_id, COALESCE(sum(seconds),0) AS s FROM avatar_usage WHERE created_at >= $1 GROUP BY academy_id", [monthStartIso()]);
  return rows.map((r) => ({ academy_id: r.academy_id, seconds: Number(r.s) }));
}

// ---------- live conversations ----------
export interface LiveRow {
  id: string;
  academy_id: string;
  course_id: string;
  user_id: string;
  presenter_id: string | null;
  max_seconds: number;
  questions: number;
  started_at: string;
  ended_at: string | null;
  seconds: number | null;
}
/** A conversation that was never closed is treated as over this long after its time limit. */
const LIVE_GRACE_MS = 60_000;
export const Live = {
  async byId(id: string): Promise<LiveRow | undefined> {
    return queryOne<LiveRow>("SELECT * FROM avatar_live WHERE id = $1", [id]);
  },
  async create(p: { academyId: string; courseId: string; userId: string; presenterId: string; maxSeconds: number }): Promise<LiveRow> {
    const id = newId();
    await exec("INSERT INTO avatar_live (id, academy_id, course_id, user_id, presenter_id, max_seconds, started_at) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, p.academyId, p.courseId, p.userId, p.presenterId, p.maxSeconds, nowIso()]);
    return (await Live.byId(id))!;
  },
  /** Seconds held back for conversations still open (each counts as its full time limit until it ends). */
  async reservedSeconds(academyId: string): Promise<number> {
    const cutoff = new Date(Date.now() - 3_600_000).toISOString();
    const r = await queryOne<{ s: string }>("SELECT COALESCE(sum(max_seconds),0) AS s FROM avatar_live WHERE academy_id = $1 AND ended_at IS NULL AND started_at > $2", [academyId, cutoff]);
    return Number(r?.s ?? 0);
  },
  async startedToday(userId: string): Promise<number> {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_live WHERE user_id = $1 AND started_at >= $2", [userId, since]))?.n ?? 0;
  },
  /** Counts a question; returns the new total, or null if the conversation is over or the per-conversation limit is reached. */
  async countQuestion(id: string, max: number): Promise<number | null> {
    const rows = await queryAll<{ questions: number }>("UPDATE avatar_live SET questions = questions + 1 WHERE id = $1 AND ended_at IS NULL AND questions < $2 RETURNING questions", [id, max]);
    return rows[0]?.questions ?? null;
  },
  /** Ends a conversation (once) and books the seconds actually used, capped at its limit. */
  async end(id: string, at = Date.now()): Promise<number | null> {
    const row = await Live.byId(id);
    if (!row || row.ended_at) return null;
    const used = Math.max(1, Math.min(row.max_seconds, Math.ceil((at - Date.parse(row.started_at)) / 1000)));
    const rows = await queryAll<{ id: string }>("UPDATE avatar_live SET ended_at = $1, seconds = $2 WHERE id = $3 AND ended_at IS NULL RETURNING id", [new Date(at).toISOString(), used, id]);
    if (!rows.length) return null;
    await bookAvatarSeconds({ academyId: row.academy_id, jobId: id, kind: "live", seconds: used });
    return used;
  },
  /** Closes any conversation this learner still has open (a closed tab), booking the time it ran. */
  async endOpenFor(userId: string): Promise<void> {
    const open = await queryAll<{ id: string }>("SELECT id FROM avatar_live WHERE user_id = $1 AND ended_at IS NULL", [userId]);
    for (const r of open) await Live.end(r.id);
  },
  /** Closes conversations whose time limit passed long ago without the browser saying goodbye (a closed tab): booked at their full limit. */
  async settleStale(): Promise<number> {
    const rows = await queryAll<LiveRow>("SELECT * FROM avatar_live WHERE ended_at IS NULL LIMIT 200");
    let n = 0;
    for (const r of rows) {
      const over = Date.parse(r.started_at) + r.max_seconds * 1000 + LIVE_GRACE_MS;
      if (over < Date.now() && (await Live.end(r.id, Date.parse(r.started_at) + r.max_seconds * 1000)) !== null) n++;
    }
    return n;
  },
};
