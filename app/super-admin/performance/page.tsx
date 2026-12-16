import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { AgentReports, METRIC_LABELS, metricsOf, SALES_METRICS, MARKETING_METRICS } from "@/lib/agents";
import { monthPace, platformSales } from "@/lib/agentPerformance";
import { Pill, Stat, THEME, When, ExtLink } from "@/components/AgentBits";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

export default async function PerformancePage() {
  const session = await requireSuperAdminSession();
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const [plat, salesThisMonth, marketingThisMonth, salesRecent, marketingRecent] = await Promise.all([
    platformSales(now),
    AgentReports.since(monthStart, "sales"),
    AgentReports.since(monthStart, "marketing"),
    AgentReports.ofKind("sales", 8),
    AgentReports.ofKind("marketing", 8),
  ]);
  const pace = monthPace(plat.winsThisMonth, now);
  // Agents report month-to-date totals, so the latest report of the month is the figure (adding reports up would count twice).
  const latestSales = salesThisMonth[0];
  const latestMkt = marketingThisMonth[0];
  const sales = latestSales ? metricsOf(latestSales) : {};
  const mkt = latestMkt ? metricsOf(latestMkt) : {};
  const maxWins = Math.max(pace.stretch, ...plat.months.map((m) => m.wins));
  const paceTone = pace.pace === "met" ? "green" : pace.pace === "on_pace" ? "blue" : "red";
  const paceText = pace.pace === "met" ? "Target met" : pace.pace === "on_pace" ? "On pace" : "Behind pace";

  return (
    <PortalShell brandName="SkillsAcademy.ai" brandTag="Platform Admin" themeStyle={THEME} navItems={SUPER_ADMIN_NAV()} activeHref={saHref("/super-admin/performance")} userName={session.name} userRoleLabel="Super Admin" logoutRedirect={saHref("/super-admin/login")}>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Sales &amp; marketing performance</h1>
      <p className="text-gray-500 text-sm mb-8">Trials and paying academies come from the platform itself, so they are real. Outreach and LinkedIn figures are what the agents report.</p>

      <section className="mb-10" data-testid="sales-target">
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <h2 className="font-semibold text-gray-900">Sales target this month</h2>
          <Pill tone={paceTone}>{paceText}</Pill>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <Stat label="Paying academies won this month" value={plat.winsThisMonth} sub={`Floor ${pace.floor}, aim ${pace.stretch}`} testId="stat-wins" />
          <Stat label="New signups this month" value={plat.signupsThisMonth} />
          <Stat label="On free trial now" value={plat.trialing} sub={plat.trialsEndingSoon ? `${plat.trialsEndingSoon} end within 7 days` : undefined} testId="stat-trialing" />
          <Stat label="Paying now" value={plat.paying} />
          <Stat label="Asked to cancel" value={plat.cancelling} />
        </div>
        <p className="text-xs text-gray-500 mt-2">Day {pace.dayOfMonth} of {pace.daysInMonth}. To be on pace for the floor of {pace.floor} you would expect about {pace.expectedFloor.toFixed(1)} by today. A &ldquo;win&rdquo; is an academy whose first real payment was taken this month; free (complimentary) academies are never counted.</p>
      </section>

      <section className="app-card p-6 mb-10" data-testid="monthly-wins">
        <h2 className="font-semibold text-gray-900 mb-4">Last six months</h2>
        <div className="grid gap-2">
          {plat.months.map((m) => (
            <div key={m.month} className="flex items-center gap-3 text-sm" data-testid="month-row">
              <div className="w-16 text-gray-500">{monthLabel(m.month)}</div>
              <div className="flex-1 h-5 bg-gray-100 rounded overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${(m.wins / maxWins) * 100}%` }} /></div>
              <div className="w-48 text-xs text-gray-600"><strong>{m.wins}</strong> won · {m.signups} signed up</div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2 mb-10">
        <section className="app-card p-6" data-testid="sales-agent-numbers">
          <h2 className="font-semibold text-gray-900 mb-1">Sales activity (reported by agents)</h2>
          <p className="text-xs text-gray-500 mb-4">Month-to-date totals from the latest report{latestSales ? <> (<When iso={latestSales.created_at} />)</> : null}.</p>
          {salesThisMonth.length === 0 ? <p className="text-sm text-gray-500">No sales reports this month.</p> : (
            <div className="grid grid-cols-2 gap-3 text-sm">
              {SALES_METRICS.map((k) => <div key={k} className="flex justify-between border-b border-gray-100 pb-1"><span className="text-gray-600">{METRIC_LABELS[k]}</span><strong>{sales[k] ?? 0}</strong></div>)}
            </div>
          )}
          <h3 className="text-xs font-semibold text-gray-500 mt-5 mb-2">Latest sales reports</h3>
          <ReportList rows={salesRecent} keys={SALES_METRICS} testId="sales-report" />
        </section>

        <section className="app-card p-6" data-testid="marketing-numbers">
          <h2 className="font-semibold text-gray-900 mb-1">LinkedIn (reported by the marketing agent)</h2>
          <p className="text-xs text-gray-500 mb-4">Month-to-date totals from the latest report{latestMkt ? <> (<When iso={latestMkt.created_at} />)</> : null}.</p>
          {marketingThisMonth.length === 0 ? <p className="text-sm text-gray-500">No marketing reports this month.</p> : (
            <div className="grid grid-cols-2 gap-3 text-sm">
              {MARKETING_METRICS.map((k) => (
                <div key={k} className="flex justify-between border-b border-gray-100 pb-1">
                  <span className="text-gray-600">{METRIC_LABELS[k]}</span>
                  <strong>{mkt[k] ?? 0}</strong>
                </div>
              ))}
            </div>
          )}
          <h3 className="text-xs font-semibold text-gray-500 mt-5 mb-2">Latest marketing reports</h3>
          <ReportList rows={marketingRecent} keys={MARKETING_METRICS} testId="marketing-report" />
        </section>
      </div>

      <section className="app-card p-6" data-testid="sector-mix">
        <h2 className="font-semibold text-gray-900 mb-1">Where academies come from</h2>
        <p className="text-xs text-gray-500 mb-4">Every non-free academy by sector, from the platform. Use it to point the agents at the sectors that convert.</p>
        {plat.sectors.length === 0 ? <p className="text-sm text-gray-500">No academies yet.</p> : (
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-gray-500"><tr><th className="py-1">Sector</th><th>Academies</th><th>Paying</th><th>Share paying</th></tr></thead>
            <tbody>
              {plat.sectors.map((s) => (
                <tr key={s.sector} className="border-t border-gray-100" data-testid="sector-row">
                  <td className="py-2 capitalize">{s.sector.replace(/_/g, " ")}</td><td>{s.academies}</td><td>{s.paying}</td><td>{s.academies ? Math.round((s.paying / s.academies) * 100) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PortalShell>
  );
}

function ReportList({ rows, keys, testId }: { rows: Awaited<ReturnType<typeof AgentReports.ofKind>>; keys: readonly string[]; testId: string }) {
  if (rows.length === 0) return <p className="text-sm text-gray-500">None yet.</p>;
  return (
    <div className="grid gap-3">
      {rows.map((r) => {
        const m = metricsOf(r);
        const shown = keys.filter((k) => m[k] !== undefined);
        return (
          <div key={r.id} className="text-sm border-b border-gray-100 pb-2 last:border-0" data-testid={testId}>
            <div className="flex justify-between gap-2"><span className="font-medium">{r.title}</span><span className="text-xs text-gray-400" title={formatDate(r.created_at)}><When iso={r.created_at} /></span></div>
            {shown.length > 0 && <div className="text-xs text-gray-600 mt-0.5">{shown.map((k) => `${METRIC_LABELS[k]} ${m[k]}`).join(" · ")}</div>}
            {r.summary && <p className="text-xs text-gray-500 whitespace-pre-line">{r.summary.length > 200 ? r.summary.slice(0, 200) + "…" : r.summary}</p>}
            <div className="text-xs"><ExtLink href={r.link}>Open</ExtLink></div>
          </div>
        );
      })}
    </div>
  );
}
