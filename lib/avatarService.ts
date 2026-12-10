// Orchestration for the avatar studio: turning a session (or a learner's question) into a render job, with every check in one place
// (a usable photo, an engine that has ever connected, the monthly minutes, a sensible length), and the access rule for watching a video.
import { Academies, Courses, Modules, Enrollments } from "@/lib/queries";
import { normalizeLang } from "@/lib/i18n";
import type { SessionPayload } from "@/lib/auth";
import { usablePhoto } from "@/lib/avatarPhotos";
import { avatarAllowance, Engine, Jobs, Presenters, Sessions, presenterLook, type JobRow, type PresenterRow, type SessionRow } from "@/lib/avatarStore";
import { estimateSeconds, formatMinutes, readScenes, checkScenes, pickLibraryVoice, AvatarInputError, LEARNER_DAILY_QUESTIONS, MAX_ANSWER_SECONDS, type Scene } from "@/lib/avatarRules";
import { Library } from "@/lib/avatarLibrary";
import { Anam, anamConfigured } from "@/lib/anamApi";
import { buildCorpus } from "@/lib/avatarCorpus";
import { academyHasAvatars } from "@/lib/avatarAccess";
import { AVATAR_UPGRADE_MESSAGE } from "@/lib/planFeatures";

export const DEFAULT_MAX_SECONDS = 1500;

export type Queued = { ok: true; job: JobRow } | { ok: false; error: string };

/** Is a render possible at all right now? An engine that has never connected means avatar videos aren't switched on for the platform. */
export async function engineGate(): Promise<{ ok: true; maxSeconds: number } | { ok: false; error: string }> {
  const e = await Engine.get();
  if (!e?.token_hash || !e.last_seen_at) {
    return { ok: false, error: "Avatar videos aren't switched on for this platform yet: the render engine hasn't been connected. Ask the platform owner to set it up." };
  }
  return { ok: true, maxSeconds: e.max_seconds ?? DEFAULT_MAX_SECONDS };
}

async function academyLanguage(academyId: string): Promise<string> {
  const a = await Academies.byId(academyId);
  return normalizeLang(a?.language);
}

async function allowanceGate(academyId: string, estSeconds: number): Promise<string | null> {
  const a = await avatarAllowance(academyId);
  if (estSeconds > a.remainingSeconds) {
    return a.limitMinutes === 0
      ? "Avatar videos aren't included in this academy's plan."
      : `Not enough avatar video minutes left this month: ${formatMinutes(a.remainingSeconds)} left, and this needs about ${formatMinutes(estSeconds)}. The allowance resets on ${a.resetsAt.slice(0, 10)}.`;
  }
  return null;
}

/** Queues a render of a session. If one is already waiting or running, that one is returned instead of a second. */
export async function queueSessionRender(session: SessionRow, actorId: string | null): Promise<Queued> {
  if (!(await academyHasAvatars(session.academy_id))) return { ok: false, error: AVATAR_UPGRADE_MESSAGE };
  if (session.render_job_id) {
    const cur = await Jobs.byId(session.render_job_id);
    if (cur && (cur.status === "queued" || cur.status === "claimed")) return { ok: true, job: cur };
  }
  const presenter = session.presenter_id ? await Presenters.byId(session.presenter_id) : undefined;
  if (!presenter || presenter.academy_id !== session.academy_id) return { ok: false, error: "Choose a presenter for this session first." };
  if (presenter.library_id) return queueLibraryRender(session, presenter, actorId);
  const gate = await engineGate();
  if (!gate.ok) return gate;
  const photo = await usablePhoto(session.academy_id, presenter.photo_id);
  if (!photo) return { ok: false, error: `${presenter.name}'s photo isn't available any more. Edit the presenter and choose another photo.` };
  let scenes: Scene[];
  try {
    scenes = checkScenes(readScenes(session.scenes_json));
  } catch (err) {
    return { ok: false, error: err instanceof AvatarInputError ? err.message : "Write a script first." };
  }
  const est = estimateSeconds(scenes);
  if (est > gate.maxSeconds) return { ok: false, error: `That script is about ${formatMinutes(est)} long; the render engine's limit is ${formatMinutes(gate.maxSeconds)} per video. Split it into two sessions.` };
  const blocked = await allowanceGate(session.academy_id, est);
  if (blocked) return { ok: false, error: blocked };
  const job = await Jobs.create({
    academyId: session.academy_id, kind: "session", sessionId: session.id, courseId: session.course_id, scenes, photoId: photo.id, voice: presenter.voice,
    language: await academyLanguage(session.academy_id), estSeconds: est, createdBy: actorId,
  });
  await Sessions.setRenderJob(session.id, job.id);
  return { ok: true, job };
}

/** A session whose presenter is a library avatar: rendered by the hosted avatar service as one script. */
async function queueLibraryRender(session: SessionRow, presenter: PresenterRow, actorId: string | null): Promise<Queued> {
  if (!anamConfigured()) return { ok: false, error: "Real-human avatars aren't switched on for this platform yet. Ask the platform owner to connect the avatar service (Super Admin → Avatar library)." };
  const avatar = presenter.library_id ? await Library.byId(presenter.library_id) : undefined;
  if (!avatar || !avatar.active) return { ok: false, error: `${presenter.name}'s avatar isn't available any more. Edit the presenter and choose another avatar.` };
  let scenes: Scene[];
  try {
    scenes = checkScenes(readScenes(session.scenes_json));
  } catch (err) {
    return { ok: false, error: err instanceof AvatarInputError ? err.message : "Write a script first." };
  }
  const language = await academyLanguage(session.academy_id);
  const voice = presenter.voice || pickLibraryVoice(Library.voices(avatar), language);
  if (!voice) return { ok: false, error: `${presenter.name} has no voice set up for this language. Ask the platform owner to add one (Super Admin → Avatar library).` };
  const est = estimateSeconds(scenes);
  const blocked = await allowanceGate(session.academy_id, est);
  if (blocked) return { ok: false, error: blocked };
  const job = await Jobs.create({
    academyId: session.academy_id, kind: "session", sessionId: session.id, courseId: session.course_id, scenes, photoId: presenterLook(presenter), voice: presenter.voice,
    language, estSeconds: est, createdBy: actorId, provider: "anam", providerAvatar: avatar.provider_avatar_id, providerVoice: voice,
  });
  await Sessions.setRenderJob(session.id, job.id);
  return { ok: true, job };
}

export async function cancelSessionRender(session: SessionRow): Promise<void> {
  if (!session.render_job_id) return;
  const job = await Jobs.byId(session.render_job_id);
  if (job?.provider === "anam" && job.provider_ref) await Anam.cancelVideo(job.provider_ref);
  await Jobs.cancel(session.render_job_id);
  await Jobs.dropVideo(session.render_job_id);
  await Sessions.setRenderJob(session.id, null);
}

/** Queues the short clip that answers a learner's question. Returns why not if the day's questions or the academy's minutes are used up. */
export async function queueAnswerClip(p: { academyId: string; courseId: string; userId: string; presenter: PresenterRow; question: string; answer: string }): Promise<Queued> {
  if (p.presenter.library_id) return { ok: false, error: "This presenter answers live, not with a video clip." };
  const gate = await engineGate();
  if (!gate.ok) return gate;
  const e = await Engine.get();
  if (Engine.status(e) !== "online") return { ok: false, error: "The video presenter is offline right now." };
  if ((await Jobs.questionsToday(p.userId)) >= LEARNER_DAILY_QUESTIONS) return { ok: false, error: `You've reached today's limit of ${LEARNER_DAILY_QUESTIONS} questions. Please come back tomorrow.` };
  const photo = await usablePhoto(p.academyId, p.presenter.photo_id);
  if (!photo) return { ok: false, error: "The presenter's photo isn't available." };
  const scenes: Scene[] = [{ title: "Answer", text: p.answer }];
  const est = Math.min(MAX_ANSWER_SECONDS, estimateSeconds(scenes));
  const blocked = await allowanceGate(p.academyId, est);
  if (blocked) return { ok: false, error: "This academy has used its avatar video minutes for the month." };
  const job = await Jobs.create({
    academyId: p.academyId, kind: "answer", courseId: p.courseId, userId: p.userId, question: p.question, scenes, photoId: photo.id, voice: p.presenter.voice,
    language: await academyLanguage(p.academyId), estSeconds: est, createdBy: p.userId,
  });
  return { ok: true, job };
}

/** The text a script for one module is drafted from: the module's own words, as the course notes hold them. */
export async function moduleNotes(courseId: string, moduleId: string): Promise<{ title: string; text: string } | null> {
  const mod = await Modules.byId(moduleId);
  if (!mod) return null;
  const corpus = await buildCorpus(courseId);
  const m = corpus?.modules.find((x) => x.id === moduleId);
  if (!m) return null;
  return { title: m.title, text: m.text };
}

/**
 * Who may watch a finished video: staff and learners of the academy that owns it (an answer clip only its asker and staff),
 * and a learner must be enrolled in the course the session belongs to.
 */
export async function mayWatch(session: SessionPayload | null, job: JobRow): Promise<boolean> {
  if (!session) return false;
  if (session.role === "SUPER_ADMIN") return true;
  if (!session.academyId || session.academyId !== job.academy_id) return false;
  if (session.role === "ACADEMY_ADMIN" || session.role === "INSTRUCTOR") return true;
  if (session.role !== "LEARNER") return false;
  if (job.kind === "answer") return job.user_id === session.userId;
  const s = job.session_id ? await Sessions.byId(job.session_id) : undefined;
  if (!s?.course_id) return false;
  const course = await Courses.byId(s.course_id);
  if (!course) return false;
  const enrol = await Enrollments.byCourseAndLearner(s.course_id, session.userId);
  return !!enrol && enrol.payment_status !== "unpaid";
}
