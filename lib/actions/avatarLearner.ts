"use server";

// What a learner can do with a presenter: ask a question about the course and get a written answer at once and, if the render engine is
// up and the academy has minutes left, a short video of the presenter saying it (which the page then collects as it is rendered).
import { requireTenantSession } from "@/lib/authz";
import { academyHasAvatars } from "@/lib/avatarAccess";
import { Academies, Courses, Enrollments } from "@/lib/queries";
import { normalizeLang } from "@/lib/i18n";
import { describeAiFailure } from "@/lib/aiFailure";
import { buildCorpus } from "@/lib/avatarCorpus";
import { answerQuestion } from "@/lib/avatarAi";
import { CourseAvatar, Jobs, Presenters } from "@/lib/avatarStore";
import { queueAnswerClip } from "@/lib/avatarService";
import { cleanQuestion } from "@/lib/avatarRules";

export type AskResult =
  | { ok: true; answer: string; outsideCourse: boolean; jobId: string | null; videoNote: string | null }
  | { ok: false; error: string };

export async function askPresenter(slug: string, courseId: string, rawQuestion: string, rawHistory: { q: string; a: string }[] = []): Promise<AskResult> {
  const session = await requireTenantSession(slug, ["LEARNER"]);
  const academyId = session.academyId!;
  const question = cleanQuestion(rawQuestion);
  if (!question) return { ok: false, error: "Type a question first." };
  const course = await Courses.byId(courseId);
  if (!course || course.academy_id !== academyId) return { ok: false, error: "Course not found." };
  const enrol = await Enrollments.byCourseAndLearner(courseId, session.userId);
  if (!enrol || enrol.payment_status === "unpaid") return { ok: false, error: "Enrol in this course to ask questions." };
  if (!(await academyHasAvatars(academyId))) return { ok: false, error: "Questions aren't switched on for this course." };
  const settings = await CourseAvatar.get(courseId);
  const presenter = settings?.qa_enabled && settings.presenter_id ? await Presenters.byId(settings.presenter_id) : undefined;
  if (!presenter || presenter.academy_id !== academyId) return { ok: false, error: "Questions aren't switched on for this course." };
  const academy = await Academies.byId(academyId);
  if (!academy) return { ok: false, error: "Academy not found." };
  const corpus = await buildCorpus(courseId);
  if (!corpus) return { ok: false, error: "Course not found." };

  const history = (Array.isArray(rawHistory) ? rawHistory : []).slice(-3).map((h) => ({ q: cleanQuestion(h?.q), a: String(h?.a ?? "").slice(0, 600) }));
  let answer;
  try {
    answer = await answerQuestion({ presenterName: presenter.name, academyName: academy.name, corpus, question, history, language: normalizeLang(academy.language) });
  } catch (err) {
    const f = describeAiFailure(err);
    console.error("[avatar] answer failed:", f.log);
    return { ok: false, error: f.transient ? "busy" : "failed" };
  }
  const q = await queueAnswerClip({ academyId, courseId, userId: session.userId, presenter, question, answer: answer.say });
  return { ok: true, answer: answer.say, outsideCourse: answer.outsideCourse, jobId: q.ok ? q.job.id : null, videoNote: q.ok ? null : q.error };
}

export type AnswerStatus = { status: "queued" | "rendering" | "ready" | "failed"; progress: number; url?: string };

/** Polled by the browser while an answer clip renders. Only the learner who asked can see it. */
export async function answerStatus(slug: string, jobId: string): Promise<AnswerStatus> {
  const session = await requireTenantSession(slug, ["LEARNER"]);
  const job = await Jobs.byId(String(jobId));
  if (!job || job.kind !== "answer" || job.user_id !== session.userId || job.academy_id !== session.academyId) return { status: "failed", progress: 0 };
  if (job.status === "done") return { status: "ready", progress: 100, url: `/api/avatar-video/${job.id}` };
  if (job.status === "failed" || job.status === "cancelled") return { status: "failed", progress: 0 };
  return { status: job.status === "claimed" ? "rendering" : "queued", progress: job.status === "claimed" ? job.progress : 0 };
}
