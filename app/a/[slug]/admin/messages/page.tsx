import { notFound } from "next/navigation";
import { Academies, Templates, Users } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import MessageComposer from "@/components/MessageComposer";
import MessageHistory from "@/components/MessageHistory";
import { ADMIN_NAV } from "@/lib/nav";
import { agentCoursesFor } from "@/lib/aiAgent";
import { messageHistory } from "@/lib/learnerMail";
import { sendLearnerMessage, previewAudience } from "@/lib/actions/learnerMessages";

export default async function AdminMessagesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ course?: string }> }) {
  const { slug } = await params;
  const { course: courseParam } = await searchParams;
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.bySlug(slug);
  const me = await Users.byId(session.userId);
  if (!academy || !me) notFound();
  const template = (await Templates.byId(academy.template_id))!;
  const courses = await agentCoursesFor(session);
  const history = await messageHistory(session);

  return (
    <PortalShell
      brandName={academy.logo_text}
      brandTag="Academy Admin"
      themeStyle={themeVars(template)}
      navItems={ADMIN_NAV(slug)}
      activeHref={`/a/${slug}/admin/messages`}
      userName={session.name}
      userRoleLabel="Academy Admin"
      logoutRedirect={`/a/${slug}/login`}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage />}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Email learners</h1>
      <p className="text-gray-500 text-sm mb-8">Write to everyone in your academy, or to the learners on one course. To invite people to a course they haven&apos;t joined, use Promote.</p>
      <div className="app-card p-6 mb-8">
        <MessageComposer
          action={sendLearnerMessage.bind(null, slug, "message")}
          preview={previewAudience.bind(null, slug)}
          kind="message"
          courses={courses.map((c) => ({ id: c.id, title: c.title, description: c.description, price: "", published: true }))}
          canAcademy
          academyName={academy.name}
          senderEmail={me.email}
          initialCourseId={courseParam}
        />
      </div>
      <MessageHistory rows={history} showSender />
    </PortalShell>
  );
}
