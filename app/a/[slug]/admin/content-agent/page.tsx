import { requireTenantSession } from "@/lib/authz";
import { ADMIN_NAV } from "@/lib/nav";
import ContentAgentPage from "@/components/ContentAgentPage";
import { InsightReports } from "@/lib/insights";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ done?: string; error?: string; insight?: string; n?: string }>;
}) {
  const { slug } = await params;
  const { done, error, insight, n } = await searchParams;
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  // A request drafted by the Learning insights agent, loaded from this academy's own saved report (never from the address).
  let prefill: { prompt: string; courseId: string } | undefined;
  if (insight && session.academyId) {
    const report = await InsightReports.byId(session.academyId, insight);
    const a = report?.findings[Number(n)]?.action;
    if (a && a.type === "improve_module") prefill = { prompt: a.request, courseId: a.courseId };
  }
  return <ContentAgentPage slug={slug} area="admin" session={session} navItems={ADMIN_NAV(slug)} notice={done} error={error} prefill={prefill} />;
}
