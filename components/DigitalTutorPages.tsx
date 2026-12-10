// The Digital Tutor section for academy admins and instructors: a list of the academy's courses with their avatar and video status, and
// one page per course where the avatar is chosen for the course and for each module (see PresenterPanels). The course and module screens
// themselves carry no avatar controls.
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Academies, Templates, Courses, Modules, Plans } from "@/lib/queries";
import { planHasAvatars } from "@/lib/planFeatures";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import { ADMIN_NAV, INSTRUCTOR_NAV } from "@/lib/nav";
import { CoursePresenterCard, PlacePanel, loadPanelData, Allowance, type PanelNotice } from "@/components/PresenterPanels";
import { CourseAvatar, Presenters, Sessions, avatarAllowance } from "@/lib/avatarStore";
import { Library } from "@/lib/avatarLibrary";
import { anamConfigured } from "@/lib/anamApi";
import { tutorHome } from "@/lib/avatarRules";

type Role = "ACADEMY_ADMIN" | "INSTRUCTOR";

function AvatarsLocked({ slug, role, planName }: { slug: string; role: Role; planName: string }) {
  const admin = role === "ACADEMY_ADMIN";
  return (
    <>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Digital Tutor</h1>
      <div className="app-card p-6 max-w-xl mt-4" data-testid="avatars-locked">
        <p className="text-sm text-gray-700 mb-2">
          A video presenter on your courses and modules (and live questions from learners) is included in the <strong>Growth</strong> and <strong>Enterprise</strong> plans. You&apos;re on the {planName} plan.
        </p>
        {admin ? (
          <Link href={`/a/${slug}/admin/billing`} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold inline-block mt-2" data-testid="avatars-upgrade">Upgrade from Billing</Link>
        ) : (
          <p className="text-sm text-gray-500">Ask an academy admin to upgrade the plan from Billing.</p>
        )}
      </div>
    </>
  );
}

async function frame(slug: string, role: Role) {
  const session = await requireTenantSession(slug, [role]);
  const academy = await Academies.bySlug(slug);
  if (!academy) notFound();
  const template = (await Templates.byId(academy.template_id))!;
  const admin = role === "ACADEMY_ADMIN";
  const home = tutorHome(slug, role);
  const wrap = (children: ReactNode) => (
    <PortalShell
      brandName={academy.logo_text}
      brandTag={admin ? "Academy Admin" : "Instructor"}
      themeStyle={themeVars(template)}
      navItems={admin ? ADMIN_NAV(slug) : INSTRUCTOR_NAV(slug)}
      activeHref={home}
      userName={session.name}
      userRoleLabel={admin ? "Academy Admin" : "Instructor"}
      logoutRedirect={`/a/${slug}/login`}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage={admin} />}
    >
      {children}
    </PortalShell>
  );
  const plan = await Plans.byId(academy.plan_id);
  const locked = !planHasAvatars(plan?.key);
  const lockedView = () => wrap(<AvatarsLocked slug={slug} role={role} planName={plan?.name ?? "current"} />);
  return { session, academy, home, wrap, locked, lockedView };
}

/** Digital Tutor home: every course, who teaches it, and how many of its videos are ready. */
export async function DigitalTutorList({ slug, role }: { slug: string; role: Role }) {
  const { academy, home, wrap, locked, lockedView } = await frame(slug, role);
  if (locked) return lockedView();
  const [courses, settings, presenters, sessions, avatars, allowance] = await Promise.all([
    Courses.listByAcademy(academy.id), CourseAvatar.listForAcademy(academy.id), Presenters.list(academy.id), Sessions.list(academy.id), Library.list(true), avatarAllowance(academy.id),
  ]);
  const moduleCounts = new Map<string, number>();
  await Promise.all(courses.map(async (c) => moduleCounts.set(c.id, (await Modules.listByCourse(c.id)).length)));
  const avatarOf = (courseId: string) => {
    const pid = settings.find((s) => s.course_id === courseId)?.presenter_id;
    const p = pid ? presenters.find((x) => x.id === pid) : undefined;
    return { presenter: p, avatar: p?.library_id ? avatars.find((a) => a.id === p.library_id) : undefined, qa: !!settings.find((s) => s.course_id === courseId)?.qa_enabled };
  };
  return wrap(
    <>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Digital Tutor</h1>
      <p className="text-gray-500 text-sm mb-6 max-w-3xl">
        Give a course a real-human avatar. The avatar introduces the course, delivers each module as a talking video (the AI can write the script from your content), and can talk with learners live and answer their questions from your course material. Choose a course to set it up.
      </p>
      {!anamConfigured() && (
        <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 text-sm max-w-3xl" data-testid="hosted-banner">
          Real-human avatars aren&apos;t switched on for this platform yet, so you can set everything up but videos and live questions won&apos;t start. Ask your platform owner to connect the avatar service.
        </div>
      )}
      <div className="max-w-3xl"><Allowance a={allowance} slug={slug} area={role === "ACADEMY_ADMIN" ? "admin" : "instructor"} /></div>
      {courses.length === 0 ? (
        <p className="text-sm text-gray-600" data-testid="tutor-empty">You have no courses yet. Create a course first, then come back to give it an avatar.</p>
      ) : (
        <div className="grid gap-3" data-testid="tutor-course-list">
          {courses.map((c) => {
            const { presenter, avatar, qa } = avatarOf(c.id);
            const mine = sessions.filter((s) => s.course_id === c.id);
            const ready = mine.filter((s) => s.duration_seconds !== null).length;
            const inProgress = mine.filter((s) => s.state === "waiting" || s.state === "rendering").length;
            const total = (moduleCounts.get(c.id) ?? 0) + 1;
            return (
              <Link key={c.id} href={`${home}/${c.id}`} className="app-card p-4 flex flex-wrap items-center gap-4 hover:shadow-md transition-shadow" data-testid="tutor-course-row">
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={Library.imageSrc(avatar)} alt="" className="w-14 h-14 rounded-full object-cover object-top bg-gray-100" />
                ) : (
                  <span className="w-14 h-14 rounded-full bg-gray-100 grid place-items-center text-2xl" aria-hidden>🎓</span>
                )}
                <div className="flex-1 min-w-[12rem]">
                  <div className="font-semibold text-gray-900">{c.cover_emoji} {c.title}</div>
                  <div className="text-xs text-gray-600">
                    {presenter ? <>Avatar: <span data-testid="tutor-avatar-name">{presenter.name}</span>{qa ? " · learners can ask questions live" : ""}</> : <span data-testid="tutor-no-avatar">No avatar yet</span>}
                  </div>
                </div>
                <div className="text-xs text-gray-600 text-right">
                  <div>{ready} of {total} video{total === 1 ? "" : "s"} ready{inProgress > 0 ? ` · ${inProgress} in progress` : ""}</div>
                  <div className="text-[11px] text-gray-500">course introduction + {moduleCounts.get(c.id) ?? 0} module{(moduleCounts.get(c.id) ?? 0) === 1 ? "" : "s"}</div>
                </div>
                <span className="app-link text-sm font-semibold">{presenter ? "Manage" : "Add an avatar"} →</span>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

/** One course in the Digital Tutor: its avatar, live questions, the introduction video and a presenter section for every module. */
export async function DigitalTutorCourse({ slug, role, courseId, notice }: { slug: string; role: Role; courseId: string; notice?: PanelNotice }) {
  const { academy, home, wrap, locked, lockedView } = await frame(slug, role);
  if (locked) return lockedView();
  const course = await Courses.byId(courseId);
  if (!course || course.academy_id !== academy.id) notFound();
  const [modules, data] = await Promise.all([Modules.listByCourse(courseId), loadPanelData(academy.id, courseId)]);
  const area = role === "INSTRUCTOR" ? "instructor" : "admin";
  const c = { id: course.id, title: course.title };
  return wrap(
    <>
      <Link href={home} className="text-sm app-link mb-4 inline-block">← Digital Tutor</Link>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{course.cover_emoji} {course.title}</h1>
        <Link href={`/a/${slug}/${area}/courses/${course.id}`} className="text-sm app-link">Edit the course →</Link>
      </div>
      <div className="grid gap-6 max-w-4xl">
        <CoursePresenterCard slug={slug} area={area} course={c} modules={modules.map((m) => ({ id: m.id, title: m.title }))} data={data} notice={notice} />
        <div className="app-card p-6" id="modules" data-testid="tutor-modules">
          <h2 className="font-semibold text-gray-900 mb-1">Modules ({modules.length})</h2>
          <p className="text-sm text-gray-600 mb-4 max-w-3xl">Open a module to give it a video from the course&apos;s avatar (or another one). Write the script yourself or tick the AI box to have it written from the module&apos;s content.</p>
          {modules.length === 0 ? (
            <p className="text-sm text-gray-500">This course has no modules yet. Add modules on the <Link href={`/a/${slug}/${area}/courses/${course.id}`} className="underline">course page</Link>.</p>
          ) : (
            <div className="grid gap-2">
              {modules.map((m, i) => (
                <PlacePanel key={m.id} slug={slug} area={area} course={c} moduleId={m.id} moduleTitle={`${i + 1}. ${m.title}`} data={data} notice={notice} />
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
