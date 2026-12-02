import { notFound } from "next/navigation";
import Link from "next/link";
import { Academies, Templates, Users, Courses, Modules, Plans } from "@/lib/queries";
import { planHasPromotion } from "@/lib/planFeatures";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import { formatGBP } from "@/lib/utils";
import { currentOrigin } from "@/lib/requestOrigin";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import PromoteLinks from "@/components/PromoteLinks";
import MessageComposer from "@/components/MessageComposer";
import MessageHistory from "@/components/MessageHistory";
import { ADMIN_NAV } from "@/lib/nav";
import { messageHistory } from "@/lib/learnerMail";
import { sendLearnerMessage, previewAudience } from "@/lib/actions/learnerMessages";

export default async function PromotePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ course?: string }> }) {
  const { slug } = await params;
  const { course: courseParam } = await searchParams;
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.bySlug(slug);
  const me = await Users.byId(session.userId);
  if (!academy || !me) notFound();
  const template = (await Templates.byId(academy.template_id))!;
  const plan = await Plans.byId(academy.plan_id);
  const unlocked = planHasPromotion(plan?.key);
  const origin = await currentOrigin();
  const courses = await Courses.listByAcademy(academy.id);
  const withModules = await Promise.all(courses.map(async (c) => ({ c, modules: await Modules.listByCourse(c.id) })));
  const published = courses.filter((c) => c.is_published);
  const history = (await messageHistory(session)).filter((m) => m.kind === "promotion");

  return (
    <PortalShell
      brandName={academy.logo_text}
      brandTag="Academy Admin"
      themeStyle={themeVars(template)}
      navItems={ADMIN_NAV(slug)}
      activeHref={`/a/${slug}/admin/promote`}
      userName={session.name}
      userRoleLabel="Academy Admin"
      logoutRedirect={`/a/${slug}/login`}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage />}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Promote your courses</h1>
      {!unlocked ? (
        <div className="app-card p-6 max-w-xl" data-testid="promote-locked">
          <p className="text-sm text-gray-700 mb-2">
            Share links, QR codes, promotion emails and share buttons on your public course pages are included in the <strong>Growth</strong> and <strong>Enterprise</strong> plans. You&apos;re on {plan?.name ?? "your current"} plan.
          </p>
          <p className="text-sm text-gray-500 mb-4">You can still email your learners from Email learners on any plan.</p>
          <Link href={`/a/${slug}/admin/billing`} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold inline-block" data-testid="promote-upgrade">Upgrade from Billing</Link>
        </div>
      ) : (
      <>
      <p className="text-gray-500 text-sm mb-8">Share a link or QR code for any course or module, or email a course to the learners who haven&apos;t joined it yet. Visitors land on the course&apos;s public page, which also has share buttons.</p>

      <h2 className="text-lg font-bold text-gray-900 mb-3">Share links and QR codes</h2>
      {courses.length === 0 ? (
        <p className="text-sm text-gray-500 mb-8" data-testid="no-courses">Create a course first and its links will appear here.</p>
      ) : (
        <div className="mb-10">
          <PromoteLinks
            slug={slug}
            origin={origin}
            academyPublished={!!academy.is_published}
            courses={withModules.map(({ c, modules }) => ({ id: c.id, title: c.title, published: !!c.is_published, modules: modules.map((m) => ({ id: m.id, title: m.title })) }))}
          />
        </div>
      )}

      <h2 id="email" className="text-lg font-bold text-gray-900 mb-3">Email a course to learners who haven&apos;t joined it</h2>
      <div className="app-card p-6 mb-8">
        <MessageComposer
          action={sendLearnerMessage.bind(null, slug, "promotion")}
          preview={previewAudience.bind(null, slug)}
          kind="promotion"
          courses={published.map((c) => ({
            id: c.id,
            title: c.title,
            description: c.description || "",
            price: c.price_pence > 0 ? formatGBP(c.price_pence) : "",
            published: true,
          }))}
          canAcademy
          academyName={academy.name}
          senderEmail={me.email}
          initialCourseId={courseParam}
        />
      </div>
      <MessageHistory rows={history} showSender />
      </>
      )}
    </PortalShell>
  );
}
