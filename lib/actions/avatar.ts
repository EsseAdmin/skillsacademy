"use server";

// The Digital Tutor section (course list and course pages), for academy admins and instructors. A presenter is one of the platform's
// real-human library avatars; a course has one (it also answers learners' questions live) and a module or the course intro may use
// another. Each place has at most one session: a script the presenter delivers as a video. Everything is checked against the
// signed-in academy: another academy's course, module, session or presenter is refused.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantSession } from "@/lib/authz";
import { academyHasAvatars } from "@/lib/avatarAccess";
import { Academies, Courses, Modules } from "@/lib/queries";
import { withAiMeter, isAiLimitError, aiLimitMessage } from "@/lib/aiUsage";
import { isAiConfigured } from "@/lib/ai";
import { describeAiFailure } from "@/lib/aiFailure";
import { CourseAvatar, Presenters, Sessions } from "@/lib/avatarStore";
import { advanceAnamJobs } from "@/lib/avatarAnam";
import { Library } from "@/lib/avatarLibrary";
import { cancelSessionRender, moduleNotes, queueSessionRender } from "@/lib/avatarService";
import { buildCorpus } from "@/lib/avatarCorpus";
import { draftScript, ScriptError } from "@/lib/avatarAi";
import { coursePage, tutorHome, panelAnchor, panelKey, AvatarInputError, cleanTitle, parseScenesForm, splitIntoScenes, type Scene } from "@/lib/avatarRules";
import type { SessionPayload } from "@/lib/auth";

const STAFF = ["ACADEMY_ADMIN", "INSTRUCTOR"] as const;
const enc = encodeURIComponent;
/** Staff of this academy; an academy whose plan has no avatars is sent back to the (locked) Digital Tutor screen. */
async function staff(slug: string) {
  const session = await requireTenantSession(slug, [...STAFF]);
  if (!(await academyHasAvatars(session.academyId!))) redirect(tutorHome(slug, session.role));
  return session;
}

async function ownCourse(session: SessionPayload, courseId: string) {
  const course = await Courses.byId(courseId);
  return course && course.academy_id === session.academyId ? course : null;
}

/** A module placement: the module must be one of the course's. An empty module id means the course's intro video. */
async function ownModule(courseId: string, moduleIdRaw: string): Promise<{ moduleId: string | null } | { error: string }> {
  const moduleId = moduleIdRaw || null;
  if (moduleId && !(await Modules.listByCourse(courseId)).some((m) => m.id === moduleId)) return { error: "That module isn't in this course." };
  return { moduleId };
}

/** Back to the course screen, at the panel the change was made in (the panel shows the notice). */
function go(page: string, moduleId: string | null | "course", q: string): never {
  const key = moduleId === "course" ? "course" : panelKey(moduleId);
  return redirect(`${page}?${q}&pv_at=${key}#${panelAnchor(key)}`);
}

function refresh(slug: string, role: string, courseId: string) {
  revalidatePath(coursePage(slug, role, courseId));
  revalidatePath(`/a/${slug}/learner/courses/${courseId}`);
}

// ---------------------------------------------------------------- the course's presenter
/** Chooses the course's presenter (a library avatar, or none) and whether learners may talk to them. */
export async function saveCoursePresenter(slug: string, courseId: string, formData: FormData): Promise<void> {
  const session = await staff(slug);
  const academyId = session.academyId!;
  const page = coursePage(slug, session.role, courseId);
  const course = await ownCourse(session, courseId);
  if (!course) redirect(tutorHome(slug, session.role));
  const libraryId = String(formData.get("library_id") || "");
  let presenterId: string | null = null;
  if (libraryId) {
    const avatar = await Library.byId(libraryId);
    if (!avatar || !avatar.active) go(page, "course", `pv_error=${enc("That avatar isn't available. Please choose another.")}`);
    presenterId = (await Presenters.forAvatar(academyId, avatar, session.userId ?? null)).id;
  }
  await CourseAvatar.save(courseId, academyId, presenterId, formData.get("qa") === "on");
  if (presenterId && formData.get("apply_all") === "on") await Sessions.setPresenterForCourse(courseId, presenterId);
  refresh(slug, session.role, courseId);
  go(page, "course", "pv_saved=presenter");
}

// ---------------------------------------------------------------- one place's session
async function sessionHere(academyId: string, courseId: string, moduleId: string | null) {
  const mine = await Sessions.listForCourse(courseId);
  return mine.find((s) => s.academy_id === academyId && (s.module_id ?? null) === moduleId);
}

/** Saves the script (and avatar) for the course intro or one module, and optionally queues the render. */
export async function savePlaceSession(slug: string, courseId: string, moduleIdRaw: string, formData: FormData): Promise<void> {
  const session = await staff(slug);
  const academyId = session.academyId!;
  const page = coursePage(slug, session.role, courseId);
  const course = await ownCourse(session, courseId);
  if (!course) redirect(tutorHome(slug, session.role));
  const place = await ownModule(courseId, moduleIdRaw);
  const at = "error" in place ? null : place.moduleId;
  const fail = (msg: string): never => go(page, at, `pv_error=${enc(msg)}`);
  if ("error" in place) return fail(place.error);

  let scenes: Scene[];
  try {
    scenes = parseScenesForm(formData);
  } catch (err) {
    return fail(err instanceof AvatarInputError ? err.message : "Check the script and try again.");
  }
  // the avatar: the one chosen here, or else the course's presenter
  const libraryId = String(formData.get("library_id") || "");
  let presenterId: string | null = null;
  if (libraryId) {
    const avatar = await Library.byId(libraryId);
    if (!avatar || !avatar.active) return fail("That avatar isn't available. Please choose another.");
    presenterId = (await Presenters.forAvatar(academyId, avatar, session.userId ?? null)).id;
  } else {
    presenterId = (await CourseAvatar.get(courseId))?.presenter_id ?? null;
  }
  if (!presenterId) return fail("Choose an avatar for this course (in the Presenter card above), or pick one here.");

  const modTitle = place.moduleId ? (await Modules.byId(place.moduleId))?.title : null;
  const title = cleanTitle(formData.get("title") || modTitle || `Welcome to ${course.title}`);
  const existing = await sessionHere(academyId, courseId, place.moduleId);
  let id: string;
  if (existing) {
    await Sessions.update(existing.id, { title, scenes, presenterId, courseId, moduleId: place.moduleId });
    id = existing.id;
  } else {
    id = (await Sessions.create({ academyId, title, scenes, presenterId, courseId, moduleId: place.moduleId, createdBy: session.userId ?? null })).id;
  }
  if (formData.get("intent") === "render") {
    const q = await queueSessionRender((await Sessions.byId(id))!, session.userId ?? null);
    if (!q.ok) {
      refresh(slug, session.role, courseId);
      return fail(q.error);
    }
  }
  refresh(slug, session.role, courseId);
  go(page, place.moduleId, `pv_saved=${formData.get("intent") === "render" ? "rendering" : "script"}`);
}

async function ownSession(slug: string, sessionId: string) {
  const session = await staff(slug);
  const s = await Sessions.byId(sessionId);
  if (!s || s.academy_id !== session.academyId || !s.course_id) redirect(tutorHome(slug, session.role));
  return { session, s, courseId: s.course_id!, page: coursePage(slug, session.role, s.course_id!), at: s.module_id };
}

export async function retryPlaceRender(slug: string, sessionId: string): Promise<void> {
  const { session, s, courseId, page, at } = await ownSession(slug, sessionId);
  const q = await queueSessionRender(s, session.userId ?? null);
  refresh(slug, session.role, courseId);
  go(page, at, q.ok ? "pv_saved=rendering" : "pv_error=" + enc(q.error));
}

export async function cancelPlaceRender(slug: string, sessionId: string): Promise<void> {
  const { session, s, courseId, page, at } = await ownSession(slug, sessionId);
  await cancelSessionRender(s);
  refresh(slug, session.role, courseId);
  go(page, at, "pv_saved=cancelled");
}

export async function deletePlaceSession(slug: string, sessionId: string): Promise<void> {
  const { session, s, courseId, page, at } = await ownSession(slug, sessionId);
  await cancelSessionRender(s).catch(() => {});
  await Sessions.remove(s.id);
  refresh(slug, session.role, courseId);
  go(page, at, "pv_saved=removed");
}

/** Queues a render of every script on a course that is written, has a presenter, and has no video yet. */
export async function renderCourseDrafts(slug: string, courseId: string): Promise<void> {
  const session = await staff(slug);
  const page = coursePage(slug, session.role, courseId);
  if (!(await ownCourse(session, courseId))) redirect(tutorHome(slug, session.role));
  let queued = 0;
  let firstError = "";
  for (const v of await Sessions.listForCourse(courseId)) {
    if (v.academy_id !== session.academyId || v.state !== "draft" || !v.presenter_id) continue;
    const q = await queueSessionRender(v, session.userId ?? null);
    if (q.ok) queued++;
    else { firstError = q.error; break; }
  }
  refresh(slug, session.role, courseId);
  go(page, "course", `${firstError ? "pv_error=" + enc(firstError) + "&" : ""}pv_queued=${queued}`);
}

// ---------------------------------------------------------------- AI helpers (called from the browser)
export type DraftResult = { ok: true; scenes: Scene[]; title?: string } | { ok: false; error: string };

async function aiDraft(session: SessionPayload, p: { topic: string; minutes: number; notes: string; presenterName: string; label: string }): Promise<DraftResult> {
  const academy = await Academies.byId(session.academyId!);
  if (!academy) return { ok: false, error: "Academy not found." };
  if (!isAiConfigured()) return { ok: false, error: "AI drafting isn't set up on this platform yet. You can still write the script yourself." };
  try {
    const scenes = await withAiMeter({ academyId: academy.id, userId: session.userId, source: "generate", label: p.label }, () =>
      draftScript({ topic: p.topic, audience: "", minutes: p.minutes, notes: p.notes, language: academy.language, presenterName: p.presenterName })
    );
    return { ok: true, scenes };
  } catch (err) {
    if (err instanceof ScriptError) return { ok: false, error: err.message };
    if (isAiLimitError(err)) return { ok: false, error: aiLimitMessage(err) };
    const f = describeAiFailure(err);
    console.error("[avatar] script draft failed:", f.log);
    return { ok: false, error: f.transient ? "The AI is busy just now. Wait a moment and try again." : "The AI couldn't draft that script. Try again, or write it yourself." };
  }
}

async function presenterNameFor(courseId: string): Promise<string> {
  const id = (await CourseAvatar.get(courseId))?.presenter_id;
  return (id ? (await Presenters.byId(id))?.name : null) ?? "your presenter";
}

/** An AI first draft of the script for a module (from that module's own content) or, with no module, for the course intro. It only PROPOSES: nothing is saved. */
export async function draftPlaceScript(slug: string, courseId: string, moduleIdRaw: string, minutes: number): Promise<DraftResult> {
  const session = await staff(slug);
  const course = await ownCourse(session, courseId);
  if (!course) return { ok: false, error: "That course isn't in your academy." };
  const place = await ownModule(courseId, moduleIdRaw);
  if ("error" in place) return { ok: false, error: place.error };
  const presenterName = await presenterNameFor(courseId);
  if (place.moduleId) {
    const notes = await moduleNotes(courseId, place.moduleId);
    if (!notes || notes.text.replace(/\s+/g, " ").length < 80) return { ok: false, error: `"${notes?.title ?? "This module"}" has too little written content to draft a script from yet. Add its text first, or write the script yourself.` };
    return aiDraft(session, { topic: notes.title, minutes, notes: notes.text, presenterName, label: "Presenter script (module)" });
  }
  const corpus = await buildCorpus(courseId);
  const outline = (corpus?.modules ?? []).map((m) => `${m.n}. ${m.title}`).join("\n");
  const notes = `Course: ${course.title}\n${course.description || ""}\n\nThe course has these modules:\n${outline || "(none yet)"}`;
  return aiDraft(session, { topic: `Welcome to ${course.title}`, minutes, notes, presenterName, label: "Presenter script (course intro)" });
}

/** Pastes a finished script: cut into scenes at blank lines. (No AI.) */
export async function splitAvatarScript(slug: string, text: string): Promise<Scene[]> {
  await staff(slug);
  return splitIntoScenes(String(text ?? "").slice(0, 40_000));
}

export type ModuleGenResult = { ok: true; sessionId: string; title: string; rendered: boolean; note?: string } | { ok: false; error: string; skip?: boolean };

/** Drafts a script for ONE module from that module's own content with the course's presenter (and optionally queues its render). The browser calls this module by module. */
export async function generateModuleSession(slug: string, courseId: string, moduleId: string, minutes: number, render: boolean): Promise<ModuleGenResult> {
  const session = await staff(slug);
  const academyId = session.academyId!;
  if (!(await ownCourse(session, courseId))) return { ok: false, error: "That course isn't in your academy." };
  const place = await ownModule(courseId, moduleId);
  if ("error" in place || !place.moduleId) return { ok: false, error: "That module isn't in this course." };
  const presenterId = (await CourseAvatar.get(courseId))?.presenter_id;
  const presenter = presenterId ? await Presenters.byId(presenterId) : undefined;
  if (!presenter || presenter.academy_id !== academyId) return { ok: false, error: "Choose the course's avatar first." };
  const notes = await moduleNotes(courseId, moduleId);
  if (!notes || notes.text.replace(/\s+/g, " ").length < 80) return { ok: false, skip: true, error: `"${notes?.title ?? "This module"}" has too little written content to build a script from.` };
  if (await sessionHere(academyId, courseId, moduleId)) return { ok: false, skip: true, error: `"${notes.title}" already has a presenter script.` };
  const d = await aiDraft(session, { topic: notes.title, minutes, notes: notes.text, presenterName: presenter.name, label: "Presenter script (module)" });
  if (!d.ok) return d;
  const created = await Sessions.create({ academyId, title: notes.title, scenes: d.scenes, presenterId: presenter.id, courseId, moduleId, createdBy: session.userId ?? null });
  let rendered = false;
  let note: string | undefined;
  if (render) {
    const q = await queueSessionRender(created, session.userId ?? null);
    rendered = q.ok;
    if (!q.ok) note = q.error;
  }
  refresh(slug, session.role, courseId);
  return { ok: true, sessionId: created.id, title: notes.title, rendered, note };
}

// ---------------------------------------------------------------- status (polled by a panel while a render runs)
export type SessionStatus = { state: "draft" | "waiting" | "rendering" | "ready" | "failed"; progress: number; stage: string | null; error: string | null; videoJobId: string | null };

export async function sessionStatus(slug: string, sessionId: string): Promise<SessionStatus | null> {
  const session = await staff(slug);
  let v = await Sessions.view(sessionId);
  if (!v || v.academy_id !== session.academyId) return null;
  // a render made by the hosted avatar service moves on when someone asks about it
  if (v.render_job_id) {
    await advanceAnamJobs(1, v.render_job_id).catch(() => 0);
    v = (await Sessions.view(sessionId)) ?? v;
  }
  return { state: v.state, progress: v.progress, stage: v.stage, error: v.error, videoJobId: v.video_job_id };
}

