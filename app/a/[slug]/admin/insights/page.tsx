import Link from "next/link";
import { notFound } from "next/navigation";
import { Academies, Templates } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import TopupPrompt from "@/components/TopupPrompt";
import InsightsRunButton from "@/components/InsightsRunButton";
import { ADMIN_NAV } from "@/lib/nav";
import { isAiConfigured } from "@/lib/ai";
import { getAiUsage } from "@/lib/aiUsage";
import { AREA_LABEL, InsightReports, MIN_SAMPLE_LEARNERS } from "@/lib/insights";
import { runLearningInsights } from "@/lib/actions/insights";
import { formatDateTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

const PRIORITY_STYLE = { high: "bg-red-50 text-red-700", medium: "bg-amber-50 text-amber-700", low: "bg-gray-100 text-gray-600" } as const;

function Tile({ label, value, sub, testId }: { label: string; value: string | number; sub?: string; testId?: string }) {
  return (
    <div className="app-card p-4" data-testid={testId}>
      <div className="text-2xl font-bold text-gray-900">{value}</div>
      <div className="text-xs text-gray-500 mt-1">{label}</div>
      {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
    </div>
  );
}

export default async function InsightsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ report?: string; error?: string; note?: string }> }) {
  const { slug } = await params;
  const { report: reportId, error, note } = await searchParams;
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.bySlug(slug);
  if (!academy || academy.id !== session.academyId) notFound();
  const template = (await Templates.byId(academy.template_id))!;
  const [usage, latest, history] = await Promise.all([getAiUsage(academy.id), InsightReports.latest(academy.id), InsightReports.list(academy.id)]);
  const report = reportId ? ((await InsightReports.byId(academy.id, reportId)) ?? latest) : latest;
  const aiOn = isAiConfigured();
  const s = report?.signals;

  return (
    <PortalShell
      brandName={academy.logo_text}
      brandTag="Academy Admin"
      themeStyle={themeVars(template)}
      navItems={ADMIN_NAV(slug)}
      activeHref={`/a/${slug}/admin/insights`}
      userName={session.name}
      userRoleLabel="Academy Admin"
      logoutRedirect={`/a/${slug}/login`}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage />}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Learning insights</h1>
      <p className="text-gray-500 text-sm mb-6 max-w-3xl">
        An agent that studies how your learners use your academy and suggests what to change to improve engagement, learning and interaction. It only reads your numbers and writes suggestions: nothing is sent or changed until you review it.
      </p>

      <div className="app-card p-6 mb-8" data-testid="insights-run-card">
        <form action={runLearningInsights.bind(null, slug)} className="flex flex-wrap items-center gap-4">
          <InsightsRunButton label={report ? "Analyse again" : "Analyse my learners"} />
          <span className="text-sm text-gray-500">
            {aiOn ? <>Uses 1 AI action. You have <strong data-testid="insights-ai-left">{usage.available}</strong> left this month.</> : "AI isn't set up on this platform yet, so you'll get the rule-based analysis."}
          </span>
        </form>
        <p className="text-xs text-gray-400 mt-3" data-testid="insights-privacy">
          Privacy: the agent works from counts, rates and your own course and module titles. It never sees learner names or email addresses, and none are stored in its reports.
        </p>
        {aiOn && usage.available === 0 && <div className="mt-3"><TopupPrompt slug={slug} area="admin" kind="ai" remaining={usage.available} /></div>}
      </div>

      {error && <p role="alert" className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" data-testid="insights-error">{error}</p>}
      {note === "limit" && <p className="mb-6 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="insights-note">Your academy has used its AI allowance for the month, so this is the rule-based analysis. Top up on the Billing page, or wait for the allowance to reset, to get the AI-written version.</p>}
      {note === "rules" && <p className="mb-6 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="insights-note">The AI couldn&apos;t be used for this run, so this is the rule-based analysis of the same numbers.</p>}

      {!report || !s ? (
        <div className="app-card p-8 text-center text-sm text-gray-500" data-testid="insights-empty">
          No analysis yet. Press &ldquo;Analyse my learners&rdquo; to get your first one. It takes about a minute.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 mb-3" data-testid="insights-meta">
            <span className={`rounded-full px-2 py-0.5 font-semibold ${report.source === "ai" ? "bg-blue-50 text-blue-700" : "bg-gray-100 text-gray-600"}`}>{report.source === "ai" ? "AI analysis" : "Rule-based analysis"}</span>
            <span>{formatDateTime(report.created_at)}</span>
            <span>· last {s.windowDays} days · {s.learners.total} learners · {s.enrolments.total} enrolments</span>
          </div>

          {!s.enoughData && (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="insights-small">
              Fewer than {MIN_SAMPLE_LEARNERS} learners or enrolments so far, so there is not enough activity for firm conclusions. Treat everything below as a first look.
            </p>
          )}

          {report.summary && <p className="text-gray-800 mb-6 max-w-3xl" data-testid="insights-summary">{report.summary}</p>}

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-8" data-testid="insights-tiles">
            <Tile label="Active learners" value={s.learners.active} sub={`${s.learners.activePrevious} the 30 days before`} testId="tile-active" />
            <Tile label="Gone quiet (14+ days)" value={s.learners.inactive} testId="tile-inactive" />
            <Tile label="Enrolled, never started" value={s.learners.neverStarted} />
            <Tile label="Quiz pass rate" value={s.quality.passPct === null ? "–" : `${s.quality.passPct}%`} sub={`${s.quality.quizAttempts} attempts`} />
            <Tile label="Learner forum posts" value={s.interaction.forumPosts} sub={`${s.interaction.forumPostsPrevious} the 30 days before`} />
            <Tile label="Tutor conversations" value={s.interaction.tutorSessions} sub={s.interaction.tutorLearners ? `${s.interaction.tutorLearners} learners` : undefined} />
          </div>

          <h2 className="font-semibold text-gray-900 mb-3">What to do next</h2>
          <div className="grid gap-4 mb-10" data-testid="insights-list">
            {report.findings.length === 0 && <p className="text-sm text-gray-500">Nothing stands out. Learners look healthy on the numbers the agent can see.</p>}
            {report.findings.map((f, i) => (
              <article key={i} className="app-card p-5" data-testid="insight-card">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className={`text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 ${PRIORITY_STYLE[f.priority]}`}>{f.priority} priority</span>
                  <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 bg-gray-100 text-gray-600">{AREA_LABEL[f.area]}</span>
                </div>
                <h3 className="font-semibold text-gray-900">{f.title}</h3>
                {f.evidence && <p className="text-xs text-gray-500 mt-1"><strong>The numbers:</strong> {f.evidence}</p>}
                <p className="text-sm text-gray-700 mt-2 whitespace-pre-line">{f.suggestion}</p>
                {f.effect && <p className="text-xs text-gray-500 mt-1"><strong>Why it helps:</strong> {f.effect}</p>}
                {f.action.type === "nudge" && (
                  <div className="mt-3">
                    <Link prefetch={false} href={`/a/${slug}/admin/messages?insight=${report.id}&n=${i}`} className="app-btn-primary inline-block rounded-md px-4 py-2 text-sm font-semibold" data-testid="action-nudge">Review the reminder email →</Link>
                    <span className="text-xs text-gray-400 ml-3">A draft, for you to read and send.</span>
                  </div>
                )}
                {f.action.type === "improve_module" && (
                  <div className="mt-3">
                    <Link prefetch={false} href={`/a/${slug}/admin/content-agent?insight=${report.id}&n=${i}`} className="app-btn-primary inline-block rounded-md px-4 py-2 text-sm font-semibold" data-testid="action-improve">Ask the Content agent to improve it →</Link>
                    <span className="text-xs text-gray-400 ml-3">It writes a draft; nothing changes until you approve it.</span>
                  </div>
                )}
              </article>
            ))}
          </div>

          <details className="app-card p-5 mb-8" data-testid="insights-numbers">
            <summary className="font-semibold text-gray-900 cursor-pointer">The numbers behind this</summary>
            <div className="mt-4 grid gap-6 text-sm">
              <div>
                <div className="text-xs font-semibold text-gray-500 mb-1">Courses</div>
                <table className="w-full text-left">
                  <thead className="text-xs text-gray-500"><tr><th className="py-1">Course</th><th>Enrolled</th><th>Finished</th><th>Gone quiet</th><th>Avg progress</th></tr></thead>
                  <tbody>{s.courses.map((c) => <tr key={c.id} className="border-t border-gray-100"><td className="py-1.5 pr-3">{c.title}</td><td>{c.enrolled}</td><td>{c.completed}</td><td>{c.stalled}</td><td>{c.avgProgress}%</td></tr>)}</tbody>
                </table>
              </div>
              <div>
                <div className="text-xs font-semibold text-gray-500 mb-1">Last 8 weeks</div>
                <table className="w-full text-left">
                  <thead className="text-xs text-gray-500"><tr><th className="py-1">Week of</th><th>New enrolments</th><th>Modules completed</th></tr></thead>
                  <tbody>{s.weekly.map((w) => <tr key={w.week} className="border-t border-gray-100"><td className="py-1.5">{w.week}</td><td>{w.enrolments}</td><td>{w.completions}</td></tr>)}</tbody>
                </table>
              </div>
              {s.rhythm.busiestDays.length > 0 && <p className="text-gray-600">Busiest days: {s.rhythm.busiestDays.join(", ")}. Busiest hours (UTC): {s.rhythm.busiestHoursUtc.map((h) => `${String(h).padStart(2, "0")}:00`).join(", ")}.</p>}
            </div>
          </details>
        </>
      )}

      {history.length > 1 && (
        <div className="text-sm" data-testid="insights-history">
          <h2 className="font-semibold text-gray-900 mb-2">Earlier analyses</h2>
          <ul className="grid gap-1">
            {history.map((h) => (
              <li key={h.id}><Link prefetch={false} href={`/a/${slug}/admin/insights?report=${h.id}`} className="underline text-gray-700">{formatDateTime(h.created_at)}</Link> <span className="text-gray-400">· {h.source === "ai" ? "AI" : "rule-based"}</span></li>
            ))}
          </ul>
        </div>
      )}
    </PortalShell>
  );
}
