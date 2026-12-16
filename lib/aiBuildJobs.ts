// The queue behind "Generate with AI" content building.
//
// Why a queue: Netlify cuts a request off at about 30 seconds (the gateway
// returns a 504), and a planned module that becomes a PowerPoint plus a Word
// exercise sheet needs two AI calls plus file building and storing. Building a
// whole plan in one request therefore sometimes ran out of time. Instead the
// plan's structure (theme, homepage text, courses) is saved straight away and
// every module becomes a job here; the admin's browser then asks for one step
// at a time, each comfortably inside the limit (see components/PlanBuildProgress).
//
// Rules: jobs only ever come from our own plan sanitiser, a step only claims
// jobs of the caller's own academy, a job is claimed atomically (two tabs can't
// build the same module twice), and a step that dies half-way is picked up
// again after a minute.
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";
import { Academies, Courses, Modules } from "@/lib/queries";
import { normalizeLang } from "@/lib/i18n";
import { buildModulePack, type ContentProvider, type ModuleSpec } from "@/lib/aiModuleBuild";
import { isAiConfigured } from "@/lib/ai";
import { illustrateCourse, illustrateModule } from "@/lib/illustrationStore";
import type { SvgDrawer } from "@/lib/aiIllustration";
import { describeAiFailure } from "@/lib/aiFailure";
import { MODULE_MINUTES_BY_KIND } from "@/lib/courseTypes";

// A step must finish well inside Netlify's ~30s: the AI calls get what is left
// of this budget (minus a reserve for building and storing the files).
export const STEP_BUDGET_MS = 22_000;
const STALE_RUNNING_MS = 60_000;
// A job that fails for a brief reason (the AI was slow or busy for a moment) is put back in the queue this many times before it is
// reported as failed, so most hiccups never reach the person.
export const MAX_AUTO_RETRIES = 2;

export interface BuildJobPayload {
  // A module to build — or, for a picture job, an AI-designed illustration of a
  // course or module (no spec). Pictures are best-effort: if one can't be drawn
  // the default picture stays and the batch is not marked as failed.
  spec?: ModuleSpec;
  image?: { target: "course" | "module"; id: string };
  primary: string;
  accent: string;
  // Content-agent module: real content only, never a placeholder draft (see BuildContext.strict).
  strict?: boolean;
  // How many times this job has already been put back in the queue after a brief failure (see runJob).
  attempts?: number;
}

interface JobRow {
  id: string;
  batch_id: string;
  academy_id: string;
  course_id: string;
  created_by: string;
  slot: number;
  payload_json: string;
  status: "PENDING" | "RUNNING" | "DONE" | "FAILED";
}

export interface BuildProgress {
  total: number;
  done: number;
  pending: number;
  failed: number;
  richModuleCount: number;
  fallbackCount: number;
  // Plain-language reasons for the failed jobs of the batch (at most three, no internals).
  failures: string[];
}

const EMPTY: BuildProgress = { total: 0, done: 0, pending: 0, failed: 0, richModuleCount: 0, fallbackCount: 0, failures: [] };

export async function queueBuildJobs(
  academyId: string,
  createdBy: string,
  jobs: { courseId: string; slot: number; payload: BuildJobPayload }[]
): Promise<string> {
  const batchId = newId();
  for (const j of jobs) {
    await exec(
      `INSERT INTO ai_build_jobs (id, batch_id, academy_id, course_id, created_by, slot, payload_json, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8)`,
      [newId(), batchId, academyId, j.courseId, createdBy, j.slot, JSON.stringify(j.payload), nowIso()]
    );
  }
  return batchId;
}

/** Progress of the academy's most recent batch (all zeros if there never was one). */
export async function buildProgress(academyId: string): Promise<BuildProgress> {
  const latest = await queryOne<{ batch_id: string }>("SELECT batch_id FROM ai_build_jobs WHERE academy_id = $1 ORDER BY seq DESC LIMIT 1", [academyId]);
  if (!latest) return EMPTY;
  const r = await queryOne<{ total: number; done: number; pending: number; failed: number; rich: number; fb: number }>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status IN ('DONE','FAILED'))::int AS done,
            COUNT(*) FILTER (WHERE status IN ('PENDING','RUNNING'))::int AS pending,
            COUNT(*) FILTER (WHERE status = 'FAILED' AND dismissed = 0)::int AS failed,
            COALESCE(SUM(rich_count), 0)::int AS rich,
            COALESCE(SUM(fallback_count), 0)::int AS fb
       FROM ai_build_jobs WHERE academy_id = $1 AND batch_id = $2`,
    [academyId, latest.batch_id]
  );
  if (!r) return EMPTY;
  const failures = r.failed
    ? (await queryAll<{ error: string }>("SELECT DISTINCT error FROM ai_build_jobs WHERE academy_id = $1 AND batch_id = $2 AND status = 'FAILED' AND dismissed = 0 AND error IS NOT NULL LIMIT 3", [academyId, latest.batch_id])).map((x) => x.error)
    : [];
  return { total: r.total, done: r.done, pending: r.pending, failed: r.failed, richModuleCount: r.rich, fallbackCount: r.fb, failures };
}

/** What to tell the person when a job fails — never the raw error. */
function friendlyError(err: unknown): string {
  return describeAiFailure(err).message;
}

async function claimNext(academyId: string): Promise<JobRow | undefined> {
  // Give back jobs whose step died (a dropped request) so they aren't stuck.
  await exec(
    "UPDATE ai_build_jobs SET status = 'PENDING' WHERE academy_id = $1 AND status = 'RUNNING' AND started_at < $2",
    [academyId, new Date(Date.now() - STALE_RUNNING_MS).toISOString()]
  );
  const rows = await queryAll<JobRow>(
    `UPDATE ai_build_jobs SET status = 'RUNNING', started_at = $2
      WHERE id = (SELECT id FROM ai_build_jobs WHERE academy_id = $1 AND status = 'PENDING' ORDER BY seq LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, batch_id, academy_id, course_id, created_by, slot, payload_json, status`,
    [academyId, nowIso()]
  );
  return rows[0];
}

function parsePayload(raw: string): BuildJobPayload | null {
  try {
    const p = JSON.parse(raw) as BuildJobPayload;
    if (!p) return null;
    if (p.image && (p.image.target === "course" || p.image.target === "module") && typeof p.image.id === "string") return p;
    return p.spec && typeof p.spec.title === "string" ? p : null;
  } catch {
    return null;
  }
}

// Modules that need no AI call finish in milliseconds, so several can share a step.
function needsAi(payload: BuildJobPayload): boolean {
  if (payload.image) return true;
  const spec = payload.spec;
  if (!spec) return true;
  return spec.kind === "SLIDES" || spec.kind === "DOCUMENT" || spec.kind === "SCORM" || spec.kind === "INTERACTIVE" || (spec.kind === "VIDEO" && !spec.url);
}

/** Queues a picture job in the same batch as `job` (so batch progress includes it). */
async function enqueuePicture(job: JobRow, target: "course" | "module", id: string, payload: BuildJobPayload): Promise<void> {
  await exec(
    `INSERT INTO ai_build_jobs (id, batch_id, academy_id, course_id, created_by, slot, payload_json, status, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8)`,
    [newId(), job.batch_id, job.academy_id, job.course_id, job.created_by, 9000, JSON.stringify({ image: { target, id }, primary: payload.primary, accent: payload.accent }), nowIso()]
  );
}

async function runPictureJob(job: JobRow, payload: BuildJobPayload, deadline: number, drawer?: SvgDrawer): Promise<void> {
  const remaining = deadline - Date.now();
  let note: string | null = null;
  try {
    const timeoutMs = Math.max(4_000, Math.min(18_000, remaining - 2_000));
    if (payload.image!.target === "course") await illustrateCourse(payload.image!.id, { timeoutMs, drawer });
    else await illustrateModule(payload.image!.id, { timeoutMs, drawer, onlyIfMissing: true });
  } catch (err) {
    // Best effort: the topic-matched default picture stays.
    note = `Picture skipped: ${String((err as Error)?.message ?? err).slice(0, 200)}`;
    console.warn(`[ai] ${note}`);
  }
  await exec("UPDATE ai_build_jobs SET status='DONE', error=$2, finished_at=$3 WHERE id=$1", [job.id, note, nowIso()]);
}

async function runJob(job: JobRow, deadline: number, provider?: ContentProvider, drawer?: SvgDrawer): Promise<void> {
  const payload = parsePayload(job.payload_json);
  const course = await Courses.byId(job.course_id);
  if (payload?.image && course && course.academy_id === job.academy_id) return runPictureJob(job, payload, deadline, drawer);
  if (!payload || !payload.spec || !course || course.academy_id !== job.academy_id) {
    await exec("UPDATE ai_build_jobs SET status='FAILED', error=$2, finished_at=$3 WHERE id=$1", [job.id, "The job or its course no longer exists.", nowIso()]);
    return;
  }
  try {
    const academy = await Academies.byId(job.academy_id);
    const pack = await buildModulePack(payload.spec, {
      academyId: job.academy_id,
      createdByUserId: job.created_by,
      academyName: academy?.name || "Academy",
      language: normalizeLang(academy?.language),
      courseTitle: course.title,
      courseDescription: course.description,
      primaryColor: payload.primary,
      accentColor: payload.accent,
      deadline,
      provider,
      strict: payload.strict,
    });
    let rich = 0;
    let fallback = pack.skippedExercises;
    let k = 0;
    for (const r of pack.results) {
      await Modules.assignToCourse(job.course_id, r.module.id, job.slot + k++);
      // How long the module takes, so the course cards can show study hours.
      await Modules.setStudyMinutes(r.module.id, r.studyMinutes ?? MODULE_MINUTES_BY_KIND[r.kind] ?? 10);
      // The module's own picture (a designed one, when AI is on); exercise sheets don't need one.
      if ((drawer || isAiConfigured()) && !r.isExercises) {
        await enqueuePicture(job, "module", r.module.id, payload);
      }
      if (r.fellBack) fallback++;
      else if (r.kind !== "TEXT") rich++;
    }
    await exec("UPDATE ai_build_jobs SET status='DONE', rich_count=$2, fallback_count=$3, finished_at=$4 WHERE id=$1", [job.id, rich, fallback, nowIso()]);
  } catch (err) {
    // The log line names the real cause (HTTP status, timeout, cut-off answer...) — the screen only gets the plain-language version.
    const failure = describeAiFailure(err);
    console.error(`[ai] Build job ${job.id} failed: ${failure.log}`);
    const attempts = payload.attempts ?? 0;
    if (failure.transient && attempts < MAX_AUTO_RETRIES) {
      await exec("UPDATE ai_build_jobs SET status='PENDING', payload_json=$2 WHERE id=$1", [job.id, JSON.stringify({ ...payload, attempts: attempts + 1 })]);
      return;
    }
    await exec("UPDATE ai_build_jobs SET status='FAILED', error=$2, finished_at=$3 WHERE id=$1", [job.id, friendlyError(err), nowIso()]);
  }
}

/**
 * One step: build the next pending module (and, if the following ones need no
 * AI call, those too). Returns the batch's progress afterwards.
 */
export async function runBuildStep(academyId: string, opts: { budgetMs?: number; provider?: ContentProvider; drawer?: SvgDrawer } = {}): Promise<BuildProgress & { ranJobs: number }> {
  const deadline = Date.now() + (opts.budgetMs ?? STEP_BUDGET_MS);
  let ran = 0;
  for (;;) {
    const job = await claimNext(academyId);
    if (!job) break;
    await runJob(job, deadline, opts.provider, opts.drawer);
    ran++;
    // Only keep going while the next job is cheap; an AI job gets its own step.
    const next = await queryOne<{ payload_json: string }>("SELECT payload_json FROM ai_build_jobs WHERE academy_id = $1 AND status = 'PENDING' ORDER BY seq LIMIT 1", [academyId]);
    const nextPayload = next ? parsePayload(next.payload_json) : null;
    if (!nextPayload || needsAi(nextPayload)) break;
  }
  return { ...(await buildProgress(academyId)), ranJobs: ran };
}

/** Try the failed jobs of the latest batch again. */
export async function retryFailedJobs(academyId: string): Promise<void> {
  const latest = await queryOne<{ batch_id: string }>("SELECT batch_id FROM ai_build_jobs WHERE academy_id = $1 ORDER BY seq DESC LIMIT 1", [academyId]);
  if (!latest) return;
  await exec("UPDATE ai_build_jobs SET status='PENDING', error=NULL, dismissed=0 WHERE academy_id=$1 AND batch_id=$2 AND status='FAILED'", [academyId, latest.batch_id]);
}

/** Stops the latest batch's failed jobs from showing on screen (they stay failed; nothing is deleted). */
export async function dismissFailedJobs(academyId: string): Promise<void> {
  const latest = await queryOne<{ batch_id: string }>("SELECT batch_id FROM ai_build_jobs WHERE academy_id = $1 ORDER BY seq DESC LIMIT 1", [academyId]);
  if (!latest) return;
  await exec("UPDATE ai_build_jobs SET dismissed=1 WHERE academy_id=$1 AND batch_id=$2 AND status='FAILED'", [academyId, latest.batch_id]);
}
