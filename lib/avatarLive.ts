// Live "talk to the presenter" conversations with a library avatar: the rules for who may start one and what it costs. The provider
// only does the face and voice; the words come from OUR server (lib/avatarAi.answerQuestion over the course notes), so a learner
// can't get an answer that isn't grounded in the course.
import { Courses, Enrollments, Academies } from "@/lib/queries";
import { describeAiFailure } from "@/lib/aiFailure";
import { buildCorpus } from "@/lib/avatarCorpus";
import { answerQuestion, type Asker } from "@/lib/avatarAi";
import { normalizeLang } from "@/lib/i18n";
import { Anam, AnamError, anamConfigured } from "@/lib/anamApi";
import { Library } from "@/lib/avatarLibrary";
import { academyHasAvatars } from "@/lib/avatarAccess";
import { avatarAllowance, CourseAvatar, Live, Presenters, type LiveRow } from "@/lib/avatarStore";
import { LIVE_DAILY_SESSIONS, LIVE_MAX_SECONDS, LIVE_QUESTIONS_PER_SESSION, cleanQuestion, formatMinutes, pickLibraryVoice } from "@/lib/avatarRules";

export type LiveStart = { ok: true; liveId: string; token: string; maxSeconds: number; name: string } | { ok: false; error: string };

export async function settleStaleLive(): Promise<number> {
  return Live.settleStale();
}

/** The presenter for a course's live Q&A, if the course has one that is a library avatar. */
export async function livePresenterFor(academyId: string, courseId: string) {
  const settings = await CourseAvatar.get(courseId);
  if (!settings?.qa_enabled || !settings.presenter_id) return null;
  const presenter = await Presenters.byId(settings.presenter_id);
  if (!presenter || presenter.academy_id !== academyId || !presenter.library_id) return null;
  const avatar = await Library.byId(presenter.library_id);
  if (!avatar || !avatar.active) return null;
  return { presenter, avatar };
}

export async function startLive(p: { academyId: string; courseId: string; userId: string }): Promise<LiveStart> {
  if (!anamConfigured()) return { ok: false, error: "The video presenter isn't available right now." };
  const course = await Courses.byId(p.courseId);
  if (!course || course.academy_id !== p.academyId) return { ok: false, error: "Course not found." };
  if (!(await academyHasAvatars(p.academyId))) return { ok: false, error: "Questions aren't switched on for this course." };
  const enrol = await Enrollments.byCourseAndLearner(p.courseId, p.userId);
  if (!enrol || enrol.payment_status === "unpaid") return { ok: false, error: "Enrol in this course to talk to the presenter." };
  const found = await livePresenterFor(p.academyId, p.courseId);
  if (!found) return { ok: false, error: "Questions aren't switched on for this course." };
  const academy = await Academies.byId(p.academyId);
  if (!academy) return { ok: false, error: "Academy not found." };
  await Live.endOpenFor(p.userId);
  if ((await Live.startedToday(p.userId)) >= LIVE_DAILY_SESSIONS) return { ok: false, error: `You've reached today's limit of ${LIVE_DAILY_SESSIONS} conversations. Please come back tomorrow, or type your question instead.` };
  const language = normalizeLang(academy.language);
  const voice = found.presenter.voice || pickLibraryVoice(Library.voices(found.avatar), language);
  if (!voice) return { ok: false, error: "The presenter has no voice for this language yet." };
  const allowance = await avatarAllowance(p.academyId);
  if (allowance.remainingSeconds < LIVE_MAX_SECONDS) {
    return { ok: false, error: `This academy has used its avatar minutes for the month (${formatMinutes(allowance.remainingSeconds)} left).` };
  }
  let token: string;
  try {
    token = await Anam.createSessionToken({
      avatarId: found.avatar.provider_avatar_id,
      voiceId: voice,
      languageCode: language,
      maxSessionLengthSeconds: LIVE_MAX_SECONDS,
      // The words are supplied by our server (client-side brain); this prompt is only a fallback and never answers on its own.
      systemPrompt: `You are ${found.presenter.name}, a presenter for the course "${course.title}". Only repeat what you are given to say.`,
    });
  } catch (e) {
    console.error("[avatar] live session token failed:", e instanceof AnamError ? `${e.status} ${e.message}` : "unknown");
    return { ok: false, error: e instanceof AnamError && e.busy ? "The presenter is busy with other learners. Please try again in a minute." : "The presenter couldn't start. Please try again." };
  }
  const row: LiveRow = await Live.create({ academyId: p.academyId, courseId: p.courseId, userId: p.userId, presenterId: found.presenter.id, maxSeconds: LIVE_MAX_SECONDS });
  return { ok: true, liveId: row.id, token, maxSeconds: LIVE_MAX_SECONDS, name: found.presenter.name };
}

export type LiveAnswer = { ok: true; answer: string; outsideCourse: boolean } | { ok: false; error: "ended" | "limit" | "busy" | "failed" | "empty" };

/** One question in a live conversation: checks it is this learner's open conversation, counts it, and answers from the course notes. */
export async function answerLiveQuestion(
  p: { academyId: string; userId: string; liveId: string; question: string; history: { q: string; a: string }[] },
  ask?: Asker
): Promise<LiveAnswer> {
  const question = cleanQuestion(p.question);
  if (!question) return { ok: false, error: "empty" };
  const row = await Live.byId(String(p.liveId));
  if (!row || row.user_id !== p.userId || row.academy_id !== p.academyId || row.ended_at) return { ok: false, error: "ended" };
  if (Date.now() > Date.parse(row.started_at) + row.max_seconds * 1000 + 15_000) return { ok: false, error: "ended" };
  const presenter = row.presenter_id ? await Presenters.byId(row.presenter_id) : undefined;
  const academy = await Academies.byId(p.academyId);
  if (!presenter || presenter.academy_id !== p.academyId || !academy) return { ok: false, error: "ended" };
  if ((await Live.countQuestion(row.id, LIVE_QUESTIONS_PER_SESSION)) === null) return { ok: false, error: "limit" };
  const corpus = await buildCorpus(row.course_id);
  if (!corpus) return { ok: false, error: "failed" };
  const history = (Array.isArray(p.history) ? p.history : []).slice(-3).map((h) => ({ q: cleanQuestion(h?.q), a: String(h?.a ?? "").slice(0, 600) }));
  try {
    const a = await answerQuestion({ presenterName: presenter.name, academyName: academy.name, corpus, question, history, language: normalizeLang(academy.language) }, ask);
    return { ok: true, answer: a.say, outsideCourse: a.outsideCourse };
  } catch (err) {
    const f = describeAiFailure(err);
    console.error("[avatar] live answer failed:", f.log);
    return { ok: false, error: f.transient ? "busy" : "failed" };
  }
}
