// The Digital Tutor course page's panels (academy admins and instructors). A course has one avatar (who also answers learners' questions
// live); the course intro and each module can use it or another avatar, and the presenter's script is written by hand or by the AI from
// the module's own content, rendered as a talking video, and shown to learners on that module. These live in their own Digital Tutor section, not on the course pages.
import Link from "next/link";
import { isAiConfigured } from "@/lib/ai";
import { anamConfigured } from "@/lib/anamApi";
import { Library, type LibraryAvatar } from "@/lib/avatarLibrary";
import TopupPrompt from "@/components/TopupPrompt";
import { avatarAllowance, CourseAvatar, Presenters, Sessions, type AvatarAllowance, type CourseAvatarRow, type PresenterRow, type SessionView } from "@/lib/avatarStore";
import { estimateSeconds, formatDuration, formatMinutes, panelAnchor, panelKey } from "@/lib/avatarRules";
import AvatarScriptEditor from "@/components/AvatarScriptEditor";
import AvatarRenderStatus from "@/components/AvatarRenderStatus";
import AvatarVideoPlayer from "@/components/AvatarVideoPlayer";
import GenerateCourseSessions from "@/components/GenerateCourseSessions";
import { saveCoursePresenter, savePlaceSession, retryPlaceRender, cancelPlaceRender, deletePlaceSession, renderCourseDrafts } from "@/lib/actions/avatar";

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 bg-white";
const btn = "rounded-md px-4 py-2 text-sm font-semibold border border-gray-300 hover:bg-gray-50";
const btnAccent = "rounded-md px-4 py-2 text-sm font-semibold app-btn-accent";

const STATE_LABEL: Record<SessionView["state"], { text: string; cls: string }> = {
  draft: { text: "Script saved", cls: "bg-gray-100 text-gray-700" },
  waiting: { text: "Waiting to start", cls: "bg-amber-100 text-amber-800" },
  rendering: { text: "Rendering", cls: "bg-blue-100 text-blue-800" },
  ready: { text: "Video ready", cls: "bg-emerald-100 text-emerald-800" },
  failed: { text: "Render failed", cls: "bg-red-100 text-red-700" },
};

export interface PanelNotice { saved?: string; error?: string; queued?: string; at?: string }

export interface PanelData {
  avatars: LibraryAvatar[];
  presenters: PresenterRow[];
  sessions: SessionView[];
  settings: CourseAvatarRow | undefined;
  allowance: AvatarAllowance;
  hosted: boolean;
  aiReady: boolean;
}

export async function loadPanelData(academyId: string, courseId: string): Promise<PanelData> {
  const [avatars, presenters, sessions, settings, allowance] = await Promise.all([
    Library.list(true), Presenters.list(academyId), Sessions.listForCourse(courseId), CourseAvatar.get(courseId), avatarAllowance(academyId),
  ]);
  return { avatars, presenters, sessions: sessions.filter((s) => s.academy_id === academyId), settings, allowance, hosted: anamConfigured(), aiReady: isAiConfigured() };
}

const SAVED_TEXT: Record<string, string> = {
  presenter: "Saved.",
  script: "Script saved.",
  rendering: "Saved. The video is being made: you can leave this page and come back.",
  cancelled: "Render cancelled.",
  removed: "Presenter video removed.",
};

function Notice({ notice, here }: { notice?: PanelNotice; here: string }) {
  if (!notice || notice.at !== here) return null;
  return (
    <>
      {notice.saved && SAVED_TEXT[notice.saved] && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2 text-sm" data-testid="presenter-saved">{SAVED_TEXT[notice.saved]}</div>}
      {notice.queued && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2 text-sm" data-testid="presenter-queued">{notice.queued} video{notice.queued === "1" ? "" : "s"} queued for rendering.</div>}
      {notice.error && <div role="alert" className="mb-3 rounded-lg bg-red-50 border border-red-200 text-red-700 px-3 py-2 text-sm" data-testid="presenter-error">{notice.error}</div>}
    </>
  );
}

function AvatarTiles({ avatars, selected }: { avatars: LibraryAvatar[]; selected: string }) {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2" data-testid="avatar-library">
      <label className="relative cursor-pointer rounded-lg border border-gray-200 has-[:checked]:ring-2 has-[:checked]:ring-blue-500 has-[:checked]:border-blue-500 bg-gray-50 grid place-items-center text-center p-2 text-xs text-gray-700 min-h-[5rem]">
        <input type="radio" name="library_id" value="" defaultChecked={selected === ""} className="sr-only" data-testid="library-none" />
        No presenter
      </label>
      {avatars.map((a) => (
        <label key={a.id} title={a.description} className="relative cursor-pointer rounded-lg overflow-hidden border border-gray-200 has-[:checked]:ring-2 has-[:checked]:ring-blue-500 has-[:checked]:border-blue-500 bg-gray-50">
          <input type="radio" name="library_id" value={a.id} defaultChecked={selected === a.id} className="sr-only" data-testid={`library-${a.name.toLowerCase()}`} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={Library.imageSrc(a)} alt={a.name} className="w-full aspect-[3/4] object-cover" loading="lazy" />
          <span className="block px-2 py-1 text-[11px] text-gray-700 truncate">{a.name}</span>
        </label>
      ))}
    </div>
  );
}

export function Allowance({ a, slug, area }: { a: AvatarAllowance; slug?: string; area?: "admin" | "instructor" }) {
  const pct = a.limitMinutes > 0 ? Math.min(100, Math.round(((a.usedSeconds + a.reservedSeconds) / (a.limitMinutes * 60)) * 100)) : 100;
  const resets = new Date(a.resetsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <div className="rounded-lg border border-gray-200 p-3 mb-4" data-testid="avatar-allowance">
      <div className="text-xs text-gray-700 mb-1">
        Avatar minutes this month: <span data-testid="avatar-used">{formatMinutes(a.usedSeconds)}</span> of {a.limitMinutes} min used{a.reservedSeconds > 0 ? `, plus about ${formatMinutes(a.reservedSeconds)} in progress` : ""} · resets on {resets}
      </div>
      <div className="w-full bg-gray-100 rounded-full h-1.5"><div className={`h-1.5 rounded-full ${pct >= 90 ? "bg-red-500" : "app-btn-accent"}`} style={{ width: `${pct}%` }} /></div>
      {a.topupSeconds > 0 && <div className="text-xs text-gray-700 mt-1" data-testid="avatar-topup-balance">Plus <strong>{formatMinutes(a.topupSeconds)}</strong> of top-up avatar minutes you bought (used after the monthly allowance, never expires).</div>}
      <p className="text-[11px] text-gray-500 mt-1">Counted by the length of the finished videos and of live conversations with learners (separate from your AI actions). Need more? Buy a top-up pack from Billing, or upgrade your plan.</p>
      {slug && area && <TopupPrompt slug={slug} area={area} kind="avatar" remaining={a.remainingSeconds} />}
    </div>
  );
}

/** The course's own card: which avatar presents it, whether learners can talk to them, and the intro video. */
export function CoursePresenterCard({ slug, area, course, modules, data, notice }: {
  slug: string; area: "admin" | "instructor";
  course: { id: string; title: string };
  modules: { id: string; title: string }[];
  data: PanelData; notice?: PanelNotice;
}) {
  const presenter = data.settings?.presenter_id ? data.presenters.find((p) => p.id === data.settings!.presenter_id) : undefined;
  const avatar = presenter?.library_id ? data.avatars.find((a) => a.id === presenter.library_id) : undefined;
  const ownPhoto = presenter && !presenter.library_id;
  const drafts = data.sessions.filter((s) => s.state === "draft" && s.presenter_id).length;
  const videos = data.sessions.filter((s) => s.duration_seconds !== null).length;
  const intro = data.sessions.find((s) => !s.module_id);
  return (
    <div className="app-card p-6" id="presenter" data-testid="presenter-card">
      <h2 className="font-semibold text-gray-900 mb-1">Avatar for this course</h2>
      <p className="text-sm text-gray-600 mb-4 max-w-3xl">
        Choose a real-human avatar to teach this course. It can deliver an introduction and a talking video for each module (AI can write the script from your content), and learners can talk to it live and ask questions, answered only from this course. Learners are told it is AI-generated.
      </p>
      <Notice notice={notice} here="course" />
      {!data.hosted && (
        <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2 text-sm" data-testid="hosted-banner">
          Real-human avatars aren&apos;t switched on for this platform yet, so you can set everything up but videos and live questions won&apos;t start. Ask your platform owner to connect the avatar service.
        </div>
      )}
      <Allowance a={data.allowance} slug={slug} area={area} />
      <form action={saveCoursePresenter.bind(null, slug, course.id)} className="grid gap-3" data-testid="course-presenter-form">
        {data.avatars.length === 0 ? (
          <p className="text-xs text-gray-600" data-testid="avatar-library-empty">No avatars are available yet. Ask the platform owner to switch some on.</p>
        ) : (
          <AvatarTiles avatars={data.avatars} selected={avatar?.id ?? ""} />
        )}
        {ownPhoto && <p className="text-xs text-amber-700">This course currently uses {presenter!.name}, a presenter from an earlier version. Choose one of the avatars above to replace them.</p>}
        <label className="flex items-start gap-2 text-sm text-gray-800"><input type="checkbox" name="qa" defaultChecked={!!data.settings?.qa_enabled} className="mt-0.5" data-testid="course-qa" /> Learners can talk to the presenter and ask questions (live conversations are short and count towards your avatar minutes)</label>
        {data.sessions.length > 0 && <label className="flex items-start gap-2 text-sm text-gray-800"><input type="checkbox" name="apply_all" className="mt-0.5" data-testid="course-apply-all" /> Also use this avatar for every module video below (they will need rendering again)</label>}
        <div><button className={btnAccent} data-testid="course-presenter-save">Save presenter</button></div>
      </form>

      {presenter && (
        <div className="mt-5 grid gap-3 border-t border-gray-100 pt-4">
          <GenerateCourseSessions course={{ id: course.id, title: course.title, modules }} presenterName={presenter.name} />
          {drafts > 0 && (
            <form action={renderCourseDrafts.bind(null, slug, course.id)}><button className={btn} data-testid="render-drafts">Render the {drafts} saved script{drafts === 1 ? "" : "s"} that {drafts === 1 ? "has" : "have"} no video yet</button></form>
          )}
          <p className="text-xs text-gray-500">{videos} video{videos === 1 ? "" : "s"} ready on this course. Each module has its own section in the Modules list below.</p>
        </div>
      )}

      <div className="mt-5 border-t border-gray-100 pt-4">
        <PlacePanel slug={slug} area={area} course={course} moduleId={null} label="Course introduction" data={data} notice={notice} intro={intro} />
      </div>
    </div>
  );
}

/** One place's presenter section: the course intro (moduleId null) or one module. */
export function PlacePanel({ slug, course, moduleId, moduleTitle, label, data, notice, intro }: {
  slug: string; area: "admin" | "instructor";
  course: { id: string; title: string };
  moduleId: string | null; moduleTitle?: string; label?: string;
  data: PanelData; notice?: PanelNotice; intro?: SessionView;
}) {
  const view = moduleId ? data.sessions.find((s) => s.module_id === moduleId) : intro ?? data.sessions.find((s) => !s.module_id);
  const here = panelKey(moduleId);
  const courseP = data.settings?.presenter_id ? data.presenters.find((p) => p.id === data.settings!.presenter_id) : undefined;
  const courseAvatar = courseP?.library_id ? data.avatars.find((a) => a.id === courseP.library_id) : undefined;
  const mine = view?.presenter_id ? data.presenters.find((p) => p.id === view.presenter_id) : undefined;
  const ownChoice = mine?.library_id && mine.library_id !== courseP?.library_id ? mine.library_id : "";
  const active = !!view && (view.state === "waiting" || view.state === "rendering");
  const open = notice?.at === here || active;
  const est = view ? estimateSeconds(view.scenes) : 0;
  const times = view?.scene_times ?? [];
  const playerScenes = view ? view.scenes.map((sc, i) => ({ title: sc.title, text: sc.text, start: times.length === view.scenes.length ? times[i].start : null })) : [];
  const title = label ?? "Presenter";
  const canWrite = !!courseP || data.avatars.length > 0;
  return (
    <details id={panelAnchor(here)} open={open} className="rounded-lg border border-gray-200 bg-white" data-testid={moduleId ? "module-presenter" : "intro-presenter"} data-module={moduleId ?? ""}>
      <summary className="cursor-pointer flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <span>🎬</span>
        <span className="font-semibold text-gray-900">{moduleId ? moduleTitle ?? "Module" : title}</span>
        {view ? (
          <>
            <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_LABEL[view.state].cls}`} data-testid="presenter-state">{STATE_LABEL[view.state].text}</span>
            {view.presenter_name && <span className="text-xs text-gray-500">{view.presenter_name}</span>}
            {view.duration_seconds ? <span className="text-xs text-gray-500">{formatDuration(view.duration_seconds)}</span> : null}
            {view.stale && <span className="text-xs text-amber-700" data-testid="presenter-stale">changed since rendered</span>}
          </>
        ) : (
          <span className="text-xs text-gray-500">{courseP ? `no video yet · ${courseP.name} will present` : "no video yet"}</span>
        )}
      </summary>
      <div className="px-3 pb-3 pt-1">
        <Notice notice={notice} here={here} />
        {view && <div className="mb-3"><AvatarRenderStatus sessionId={view.id} initial={view.state} engineOnline /></div>}
        {view?.error && <div role="alert" className="mb-3 rounded-lg bg-red-50 border border-red-200 text-red-700 px-3 py-2 text-sm" data-testid="render-failed">The last render failed: {view.error}{view.duration_seconds != null ? " (the previous video is still showing to learners)" : ""}</div>}
        {view?.duration_seconds != null && view.video_job_id && (
          <section className="mb-3 max-w-3xl" data-testid="editor-video">
            {view.stale && <p className="text-xs text-amber-700 mb-2" data-testid="editor-stale">The words or the avatar have changed since this video was made. Learners still see this one until you render again.</p>}
            <AvatarVideoPlayer src={`/api/avatar-video/${view.video_job_id}`} scenes={playerScenes} title={view.title} chaptersLabel="Chapters" transcriptLabel="Transcript" />
          </section>
        )}
        {!canWrite ? (
          <p className="text-xs text-gray-600">No avatars are available yet. Ask the platform owner to switch some on.</p>
        ) : (
          <form action={savePlaceSession.bind(null, slug, course.id, moduleId ?? "")} className="grid gap-4 max-w-3xl" data-testid="place-form">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-gray-700 grid gap-1.5">Avatar
                <select name="library_id" defaultValue={ownChoice} className={input} data-testid="place-avatar">
                  <option value="">{courseAvatar ? `Same as the course (${courseAvatar.name})` : courseP ? `Same as the course (${courseP.name})` : "Same as the course (choose one above)"}</option>
                  {data.avatars.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-gray-700 grid gap-1.5">Video title
                <input name="title" defaultValue={view?.title ?? (moduleTitle ?? `Welcome to ${course.title}`)} maxLength={120} className={input} data-testid="place-title" />
              </label>
            </div>
            <AvatarScriptEditor initial={view?.scenes ?? []} aiReady={data.aiReady} draftFrom={{ courseId: course.id, moduleId: moduleId ?? "", what: moduleId ? "this module's content" : "the course description and module list" }} />
            <div className="flex flex-wrap gap-3 items-center">
              <button name="intent" value="save" className={btn} data-testid="place-save">Save script</button>
              <button name="intent" value="render" className={btnAccent} disabled={active} data-testid="place-render">{view?.duration_seconds != null ? "Save and render again" : "Save and render the video"}</button>
              {view && <span className="text-xs text-gray-500">About {formatDuration(est)} of video from the saved script.</span>}
            </div>
          </form>
        )}
        {view && (
          <div className="mt-3 flex flex-wrap gap-4 items-center">
            {active && <form action={cancelPlaceRender.bind(null, slug, view.id)}><button className={btn} data-testid="place-cancel">Cancel the render</button></form>}
            {!active && view.state === "failed" && <form action={retryPlaceRender.bind(null, slug, view.id)}><button className={btn} data-testid="place-retry">Try the render again</button></form>}
            <form action={deletePlaceSession.bind(null, slug, view.id)}><button className="text-sm text-red-700 underline" data-testid="place-delete">Remove this presenter video{view.duration_seconds != null ? " and its script" : ""}</button></form>
          </div>
        )}
        {!courseP && <p className="mt-2 text-xs text-gray-500">Tip: <Link href="#presenter" className="underline">choose the course&apos;s avatar</Link> first and every module can use it.</p>}
      </div>
    </details>
  );
}
