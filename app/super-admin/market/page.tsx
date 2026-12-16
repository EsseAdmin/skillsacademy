import Link from "next/link";
import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { MarketInsights, SEGMENTS, agentByKey } from "@/lib/agents";
import { ExtLink, Pill, THEME, When } from "@/components/AgentBits";

export const dynamic = "force-dynamic";

const SEG_LABEL: Record<string, string> = { all: "All", business: "Businesses", charity: "Charities", public: "Public sector", general: "General" };

export default async function MarketPage({ searchParams }: { searchParams: Promise<{ segment?: string }> }) {
  const session = await requireSuperAdminSession();
  const { segment } = await searchParams;
  const active = (SEGMENTS as readonly string[]).includes(segment || "") ? (segment as string) : "all";
  const items = await MarketInsights.list(active);

  return (
    <PortalShell brandName="SkillsAcademy.ai" brandTag="Platform Admin" themeStyle={THEME} navItems={SUPER_ADMIN_NAV()} activeHref={saHref("/super-admin/market")} userName={session.name} userRoleLabel="Super Admin" logoutRedirect={saHref("/super-admin/login")}>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Market analysis</h1>
      <p className="text-gray-500 text-sm mb-6">What the agents have found about the market: opportunities, competitors, tenders and funding, risks. Each finding links to its source where there is one. Treat them as leads to check, not facts you can quote.</p>

      <div className="flex flex-wrap gap-2 mb-6" data-testid="segment-filter">
        {["all", ...SEGMENTS].map((s) => (
          <Link key={s} prefetch={false} href={saHref(s === "all" ? "/super-admin/market" : `/super-admin/market?segment=${s}`)}
            className={`text-xs font-semibold rounded-full px-3 py-1.5 border ${active === s ? "bg-gray-900 text-white border-gray-900" : "border-gray-300 text-gray-700"}`}>
            {SEG_LABEL[s]}
          </Link>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="app-card p-6 text-sm text-gray-500" data-testid="market-empty">No findings{active === "all" ? "" : " in this segment"} yet. The marketing and sales agents add them as they research.</div>
      ) : (
        <div className="grid gap-4" data-testid="market-feed">
          {items.map((i) => (
            <article key={i.id} className="app-card p-5" data-testid="market-item">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <Pill tone={i.impact === "high" ? "red" : i.impact === "medium" ? "amber" : "grey"}>{i.impact} impact</Pill>
                <Pill tone="blue">{SEG_LABEL[i.segment]}</Pill>
                <span className="text-xs text-gray-400">{i.topic} · {agentByKey(i.agent_key)?.name ?? i.agent_key} · <When iso={i.created_at} /></span>
              </div>
              <h2 className="font-semibold text-gray-900">{i.headline}</h2>
              {i.detail && <p className="text-sm text-gray-600 mt-1 whitespace-pre-line">{i.detail}</p>}
              <div className="text-xs mt-2"><ExtLink href={i.source_url}>Source</ExtLink></div>
            </article>
          ))}
        </div>
      )}
    </PortalShell>
  );
}
