import { notFound } from "next/navigation";
import { Academies, Templates, Users } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import MessageComposer from "@/components/MessageComposer";
import MessageHistory from "@/components/MessageHistory";
import { INSTRUCTOR_NAV } from "@/lib/nav";
import { agentCoursesFor } from "@/lib/aiAgent";
import { messageHistory } from "@/lib/learnerMail";
import { sendLearnerMessage, previewAudience } from "@/lib/actions/learnerMessages";

export default async function InstructorMessagesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await requireTenantSession(slug, ["INSTRUCTOR"]);
  const academy = await Academies.bySlug(slug);
  const me = await Users.byId(session.userId);
  if (!academy || !me) notFound();
  const template = (await Templates.byId(academy.template_id))!;
  const courses = await agentCoursesFor(session);
  const history = await messageHistory(session);

  return (
    <PortalShell
      brandName={academy.logo_text}
      brandTag="Instructor"
      themeStyle={themeVars(template)}
      navItems={INSTRUCTOR_NAV(slug)}
      activeHref={`/a/${slug}/instructor/messages`}
      userName={session.name}
      userRoleLabel="Instructor"
      logoutRedirect={`/a/${slug}/login`}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage={false} />}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Email learners</h1>
      <p className="text-gray-500 text-sm mb-8">Write to the learners on one of your courses. Replies come straight to you.</p>
      {courses.length === 0 ? (
        <div className="app-card p-6 mb-8 text-sm text-gray-500" data-testid="no-courses">You don&apos;t teach any courses yet, so there is nobody to email.</div>
      ) : (
        <div className="app-card p-6 mb-8">
          <MessageComposer
            action={sendLearnerMessage.bind(null, slug, "message")}
            preview={previewAudience.bind(null, slug)}
            kind="message"
            courses={courses.map((c) => ({ id: c.id, title: c.title, description: c.description, price: "", published: true }))}
            canAcademy={false}
            academyName={academy.name}
            senderEmail={me.email}
          />
        </div>
      )}
      <MessageHistory rows={history} showSender={false} />
    </PortalShell>
  );
}
