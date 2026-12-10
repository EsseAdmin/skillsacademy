import { courseNeedsPayment } from "@/lib/coursePayment";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Academies, Templates, Courses, Modules, ModuleItems, ModuleSections, Enrollments, ModuleCompletions } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import { LEARNER_NAV } from "@/lib/nav";
import { getT, localeFor, normalizeLang, type MessageKey, type TFunction } from "@/lib/i18n";
import { markModuleComplete } from "@/lib/actions/learning";
import { parseVideoUrl } from "@/lib/videoModule";
import ResourceBody from "@/components/ResourceBody";
import ModuleThumb from "@/components/ModuleThumb";
import { ACTIVITY_ICON, ACTIVITY_PAGE_TYPES, AUTO_COMPLETE_TYPES } from "@/lib/activities";
import AvatarSessionVideo from "@/components/AvatarSessionVideo";
import AskPresenter from "@/components/AskPresenter";
import LiveAvatar from "@/components/LiveAvatar";
import { learnerAvatarData } from "@/lib/avatarLearnerData";

const CONTENT_ICON = ACTIVITY_ICON;

// A VIDEO module can hold a pasted YouTube/Vimeo/direct-file link, a small
// uploaded file, or (for AI-generated modules whose real video hasn't been
// added yet) just a written video brief. Embed URLs are rebuilt from the
// parsed video id (see lib/videoModule.ts), never taken straight from the
// pasted link.
function VideoModule({ m, t }: { m: { id: string; content_url: string | null; file_path: string | null; file_mime: string | null; content_text: string | null }; t: TFunction }) {
  const parsed = parseVideoUrl(m.content_url);
  const hasVideo = !!m.file_path || !!m.content_url;
  return (
    <div className="grid gap-3">
      {m.file_path ? (
        <video controls preload="metadata" className="w-full rounded-md bg-black max-h-[70vh]" src={`/api/files/${m.id}?inline=1`} />
      ) : parsed && parsed.kind === "file" ? (
        <video controls preload="metadata" className="w-full rounded-md bg-black max-h-[70vh]" src={parsed.embedUrl} />
      ) : parsed ? (
        <div className="relative w-full overflow-hidden rounded-md bg-black" style={{ aspectRatio: "16 / 9" }}>
          <iframe
            src={parsed.embedUrl}
            title={t("lcourse_video_title")}
            className="absolute inset-0 h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ) : m.content_url ? (
        <a href={m.content_url} target="_blank" rel="noreferrer" className="app-link break-all">
          {t("lcourse_video_open")}
        </a>
      ) : (
        <div className="rounded-md border border-dashed border-gray-300 bg-gray-50 px-4 py-3 text-gray-600">
          {t("lcourse_video_missing")}
        </div>
      )}
      {hasVideo && m.content_text && (
        <div className="text-sm">
          <div className="text-xs font-semibold text-gray-500 mb-1">{t("lcourse_notes")}</div>
          <p className="whitespace-pre-line text-gray-700 bg-gray-50 rounded-md p-4">{m.content_text}</p>
        </div>
      )}
    </div>
  );
}

type LearnerModule = Awaited<ReturnType<typeof Modules.listByCourse>>[number] | Awaited<ReturnType<typeof ModuleItems.listByParent>>[number];

// What a learner sees for one module (or one item inside a section): the content itself, or a link to open it.
function ModuleBody({ m, slug, courseId, t, lang }: { m: LearnerModule; slug: string; courseId: string; t: TFunction; lang: ReturnType<typeof normalizeLang> }) {
  const course = { id: courseId };
  return (
    <div className="mt-3 text-sm">
      {m.content_type === "TEXT" && (
        <p className="whitespace-pre-line text-gray-700 bg-gray-50 rounded-md p-4">{m.content_text}</p>
      )}
      {m.content_type === "URL" &&
        (m.content_url ? (
          <a href={m.content_url} target="_blank" rel="noreferrer" className="app-link break-all">
            {m.content_url} ↗
          </a>
        ) : (
          <span className="text-gray-500">{t("lcourse_link_missing")}</span>
        ))}
      {m.content_type === "FILE" && (
        <a href={`/api/files/${m.id}`} className="app-link">
          {t("lcourse_download", { file: m.file_name ?? "" })}
        </a>
      )}
      {m.content_type === "VIDEO" && <VideoModule m={m} t={t} />}
      {m.content_type === "LIVE_SESSION" && (
        <div className="text-gray-700">
          <span className="capitalize font-medium">{m.live_provider === "zoom" ? "Zoom" : "Microsoft Teams"}</span>
          {m.live_start_time && ` · ${new Date(m.live_start_time).toLocaleString(localeFor(lang))}`}
          {m.live_join_url && (
            <div className="mt-2">
              <a href={m.live_join_url} target="_blank" rel="noreferrer" className="app-btn-primary rounded-md px-4 py-2 text-xs font-semibold inline-block">
                {t("lcourse_join")}
              </a>
            </div>
          )}
        </div>
      )}
      {m.content_type === "QUIZ" && (
        <a href={`/a/${slug}/learner/quiz/${m.id}?courseId=${course.id}`} className="app-link">
          {t("lcourse_quiz")}
        </a>
      )}
      {m.content_type === "SCORM" && (
        <a href={`/a/${slug}/learner/scorm/${m.id}?courseId=${course.id}`} className="app-link">
          {t("lcourse_scorm")}
        </a>
      )}
      {(m.content_type === "PAGE" || m.content_type === "MEDIA" || m.content_type === "FOLDER") && <ResourceBody m={m} />}
      {ACTIVITY_PAGE_TYPES.includes(m.content_type) && (
        <a href={`/a/${slug}/learner/activity/${m.id}?courseId=${course.id}`} className="app-link">
          {ACTIVITY_ICON[m.content_type]} {t("lcourse_open_activity", { label: t(`act_${m.content_type}` as MessageKey) })}
        </a>
      )}

    </div>
  );
}

type CompleteAction = (formData: FormData) => void | Promise<void>;

// The tick, "Mark complete" button or "not complete" label shown beside a module or an item.
function CompletionControl({ m, done, courseId, t, boundComplete, hold }: { m: LearnerModule; done: boolean; courseId: string; t: TFunction; boundComplete: CompleteAction; hold?: boolean }) {
  if (done) return <span className="text-xs font-semibold text-emerald-600 whitespace-nowrap" data-testid="item-complete">{t("lcourse_complete")}</span>;
  if (AUTO_COMPLETE_TYPES.includes(m.content_type) || hold) return <span className="text-xs text-gray-400 whitespace-nowrap">{t("lcourse_not_complete")}</span>;
  return (
    <form action={boundComplete}>
      <input type="hidden" name="courseId" value={courseId} />
      <input type="hidden" name="moduleId" value={m.id} />
      <button type="submit" className="text-xs font-semibold rounded-md px-3 py-1.5 border border-gray-300 hover:bg-gray-50 whitespace-nowrap">
        {t("lcourse_mark_complete")}
      </button>
    </form>
  );
}

// A "Module with sections": its sections as collapsible groups, each listing its activities and resources.
function SectionedModuleCard({
  index, m, sections, items, completedIds, done, slug, courseId, t, lang, boundComplete,
}: {
  index: number;
  m: LearnerModule;
  sections: Awaited<ReturnType<typeof ModuleSections.listByModule>>;
  items: Awaited<ReturnType<typeof ModuleItems.listByParent>>;
  completedIds: Set<string>;
  done: boolean;
  slug: string;
  courseId: string;
  t: TFunction;
  lang: ReturnType<typeof normalizeLang>;
  boundComplete: CompleteAction;
}) {
  const doneCount = items.filter((i) => completedIds.has(i.id)).length;
  return (
    <div className="app-card p-5" id={`module-${m.id}`} data-testid="sectioned-module">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="text-xs text-gray-400 mt-1 w-5">{index}</span>
          <div>
            <div className="font-semibold text-gray-900 flex items-center gap-2">
              <span>{CONTENT_ICON[m.content_type]}</span> {m.title}
            </div>
            {m.description && <div className="text-sm text-gray-500 mt-1">{m.description}</div>}
            <div className="text-xs text-gray-500 mt-1" data-testid="sectioned-progress">{doneCount} / {items.length}</div>
          </div>
        </div>
        {/* Finishes by itself once every item is done; the button is only for an empty module. */}
        <CompletionControl m={m} done={done} courseId={courseId} t={t} boundComplete={boundComplete} hold={items.length > 0 && doneCount < items.length} />
      </div>
      <div className="mt-4 grid gap-4">
        {sections.map((sec) => {
          const list = items.filter((i) => i.section_id === sec.id);
          // Learners don't see a section that has nothing in it yet.
          if (list.length === 0) return null;
          return (
            <details key={sec.id} open className="rounded-lg border border-gray-200" data-testid="learner-section" data-section-title={sec.title}>
              <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 font-semibold text-gray-800 select-none">
                {sec.title}
                <span className="text-xs font-normal text-gray-500">{list.filter((i) => completedIds.has(i.id)).length} / {list.length}</span>
              </summary>
              <div className="border-t border-dashed border-gray-300">
                {list.map((it) => (
                  <div key={it.id} className="border-b border-dashed border-gray-200 last:border-b-0 px-4 py-3" data-testid="learner-item" data-item-title={it.title}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium text-gray-900 flex items-center gap-2">
                          <span>{CONTENT_ICON[it.content_type]}</span> {it.title}
                        </div>
                        {it.description && <div className="text-sm text-gray-500 mt-0.5">{it.description}</div>}
                        <ModuleBody m={it} slug={slug} courseId={courseId} t={t} lang={lang} />
                      </div>
                      <CompletionControl m={it} done={completedIds.has(it.id)} courseId={courseId} t={t} boundComplete={boundComplete} />
                    </div>
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

export default async function LearnerCoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ paid?: string }>;
}) {
  const { slug, id } = await params;
  const { paid } = await searchParams;
  const session = await requireTenantSession(slug, ["LEARNER"]);
  const academy = await Academies.bySlug(slug);
  if (!academy) notFound();
  const lang = normalizeLang(academy.language);
  const t = getT(lang);
  const template = (await Templates.byId(academy.template_id))!;
  const course = await Courses.byId(id);
  if (!course || course.academy_id !== academy.id) notFound();

  const enrollment = await Enrollments.byCourseAndLearner(id, session.userId);
  if (!enrollment) {
    redirect(courseNeedsPayment(course) ? `/a/${slug}/learner/checkout/${id}` : `/a/${slug}/learner/enrol/${id}`);
  }
  if (enrollment.payment_status === "unpaid") {
    redirect(`/a/${slug}/learner/checkout/${id}`);
  }

  const modules = await Modules.listByCourse(id);
  const completedIds = new Set(await ModuleCompletions.listByEnrollment(enrollment.id));
  const boundComplete = markModuleComplete.bind(null, slug);
  // "Module with sections": its sections and the activities/resources inside them.
  const sectioned = new Map<string, { sections: Awaited<ReturnType<typeof ModuleSections.listByModule>>; items: Awaited<ReturnType<typeof ModuleItems.listByParent>> }>();
  await Promise.all(
    modules
      .filter((m) => m.content_type === "SECTIONS")
      .map(async (m) => {
        const [sections, items] = await Promise.all([ModuleSections.listByModule(m.id), ModuleItems.listByParent(m.id)]);
        sectioned.set(m.id, { sections, items });
      })
  );

  // Avatar studio: the course's presenter video, the module videos, and "ask the presenter" when staff have switched it on.
  const avatar = await learnerAvatarData(academy.id, course.id);

  return (
    <PortalShell
      brandName={academy.logo_text}
      brandTag={t("role_learner")}
      themeStyle={themeVars(template)}
      navItems={LEARNER_NAV(slug, lang)}
      activeHref={`/a/${slug}/learner/catalog`}
      userName={session.name}
      userRoleLabel={t("role_learner")}
      logoutRedirect={`/a/${slug}/login`}
      lang={lang}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage={false} />}
    >
      <Link href={`/a/${slug}/learner`} className="text-sm app-link mb-4 inline-block">
        {t("lcourse_back")}
      </Link>
      {paid && (
        <div className="mb-6 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-5 py-4 text-sm">
          {t("lcourse_paid")}
        </div>
      )}
      <h1 className="text-2xl font-bold text-gray-900 mb-1">
        {course.cover_emoji} {course.title}
      </h1>
      <p className="text-gray-500 text-sm mb-2">{course.description}</p>
      <div className="w-full bg-gray-100 rounded-full h-2 mb-8 max-w-sm">
        <div className="h-2 rounded-full app-btn-accent" style={{ width: `${enrollment.progress_pct}%` }} />
      </div>

      {avatar.intro && (
        <div className="mb-6">
          <AvatarSessionVideo s={avatar.intro} t={t} heading={t("av_intro")} />
        </div>
      )}

      {avatar.qa?.live && (
        <LiveAvatar
          slug={slug}
          courseId={course.id}
          name={avatar.qa.presenterName}
          photoUrl={avatar.qa.photoUrl}
          labels={{
            title: t("av_ask_title", { name: avatar.qa.presenterName }),
            hint: t("av_live_hint", { name: avatar.qa.presenterName }),
            start: t("av_live_start", { name: avatar.qa.presenterName }),
            connecting: t("av_live_connecting", { name: avatar.qa.presenterName }),
            stop: t("av_live_stop"),
            ended: t("av_live_ended"),
            disclosure: t("av_live_disclosure", { name: avatar.qa.presenterName }),
            placeholder: t("av_ask_placeholder"),
            button: t("av_ask_button"),
            thinking: t("av_thinking", { name: avatar.qa.presenterName }),
            you: t("av_you"),
            error: t("av_error"),
            notCovered: t("av_not_covered"),
            listening: t("av_live_listening"),
            timeLeft: t("av_live_time"),
            limit: t("av_live_limit"),
          }}
        />
      )}

      {avatar.qa && !avatar.qa.live && (
        <AskPresenter
          slug={slug}
          courseId={course.id}
          name={avatar.qa.presenterName}
          photoUrl={avatar.qa.photoUrl}
          labels={{
            title: t("av_ask_title", { name: avatar.qa.presenterName }),
            hint: t("av_ask_hint", { name: avatar.qa.presenterName }),
            placeholder: t("av_ask_placeholder"),
            button: t("av_ask_button"),
            thinking: t("av_thinking", { name: avatar.qa.presenterName }),
            rendering: t("av_rendering", { name: avatar.qa.presenterName, pct: "{pct}" }),
            videoFailed: t("av_video_failed"),
            offline: t("av_offline"),
            you: t("av_you"),
            error: t("av_error"),
            notCovered: t("av_not_covered"),
          }}
        />
      )}

      <div className="space-y-3">
        {modules.map((m, i) => {
          const done = completedIds.has(m.id);
          const holder = sectioned.get(m.id);
          const mAvatar = avatar.byModule.get(m.id);
          if (holder) {
            return (
              <div key={m.id}>
              {mAvatar && <AvatarSessionVideo s={mAvatar} t={t} />}
              <SectionedModuleCard
                index={i + 1}
                m={m}
                sections={holder.sections}
                items={holder.items}
                completedIds={completedIds}
                done={done}
                slug={slug}
                courseId={course.id}
                t={t}
                lang={lang}
                boundComplete={boundComplete}
              />
              </div>
            );
          }
          return (
            <div key={m.id} id={`module-${m.id}`} className="app-card p-5 scroll-mt-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <span className="text-xs text-gray-400 mt-1 w-5">{i + 1}</span>
                  <ModuleThumb mod={m} colors={{ primary: template.primary_color, secondary: template.secondary_color, accent: template.accent_color }} className="w-20 h-[3.1rem] hidden sm:block" />
                  <div>
                    <div className="font-semibold text-gray-900 flex items-center gap-2">
                      <span>{CONTENT_ICON[m.content_type]}</span> {m.title}
                    </div>
                    <div className="text-sm text-gray-500 mt-1">{m.description}</div>
                    <ModuleBody m={m} slug={slug} courseId={course.id} t={t} lang={lang} />
                    {mAvatar && <AvatarSessionVideo s={mAvatar} t={t} />}
                  </div>
                </div>
                {done ? (
                  <span className="text-xs font-semibold text-emerald-600 whitespace-nowrap">{t("lcourse_complete")}</span>
                ) : !AUTO_COMPLETE_TYPES.includes(m.content_type) ? (
                  <form action={boundComplete}>
                    <input type="hidden" name="courseId" value={course.id} />
                    <input type="hidden" name="moduleId" value={m.id} />
                    <button type="submit" className="text-xs font-semibold rounded-md px-3 py-1.5 border border-gray-300 hover:bg-gray-50 whitespace-nowrap">
                      {t("lcourse_mark_complete")}
                    </button>
                  </form>
                ) : (
                  <span className="text-xs text-gray-400 whitespace-nowrap">{t("lcourse_not_complete")}</span>
                )}
              </div>
            </div>
          );
        })}
        {modules.length === 0 && <p className="text-sm text-gray-500">{t("lcourse_no_modules")}</p>}
      </div>
    </PortalShell>
  );
}
