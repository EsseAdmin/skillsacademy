import Link from "next/link";
import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { THEME, When } from "@/components/AgentBits";
import { ArticleReaders } from "@/lib/articleReaders";
import { articleBySlug } from "@/lib/siteArticles";
import { removeReader } from "@/lib/actions/readersAdmin";

export const dynamic = "force-dynamic";

export default async function ReadersPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const session = await requireSuperAdminSession();
  const { ok } = await searchParams;
  const [rows, count] = await Promise.all([ArticleReaders.list(), ArticleReaders.count()]);
  return (
    <PortalShell brandName="SkillsAcademy.ai" brandTag="Platform Admin" themeStyle={THEME} navItems={SUPER_ADMIN_NAV()} activeHref={saHref("/super-admin/readers")} userName={session.name} userRoleLabel="Super Admin" logoutRedirect={saHref("/super-admin/login")}>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Article readers</h1>
      <p className="text-gray-500 text-sm mb-4">People who registered (name, work email, confirmed by an emailed code) to read the full Insights articles. They are warm leads: they chose to read about training. The newsletter list is separate and lives under Newsletter.</p>
      {ok && <p className="text-sm text-green-700 mb-3" data-testid="readers-ok">{ok}</p>}
      <div className="flex items-center gap-4 mb-4">
        <span className="text-sm font-semibold text-gray-800" data-testid="readers-count">{count} registered</span>
        <a href={saHref("/super-admin/readers/export")} className="text-sm text-blue-700 underline" data-testid="readers-export">Download CSV</a>
      </div>
      {rows.length === 0 ? (
        <div className="app-card p-6 text-sm text-gray-500" data-testid="readers-empty">Nobody has registered yet.</div>
      ) : (
        <div className="app-card overflow-x-auto">
          <table className="w-full text-sm" data-testid="readers-table">
            <thead><tr className="text-left text-xs text-gray-500"><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Registered</th><th className="p-3">First article</th><th className="p-3">Newsletter box</th><th className="p-3"></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t" data-testid="reader-row">
                  <td className="p-3">{r.name}</td>
                  <td className="p-3">{r.email}</td>
                  <td className="p-3"><When iso={r.created_at} /></td>
                  <td className="p-3">{r.first_article ? (articleBySlug(r.first_article) ? <Link className="underline" href={`/insights/${r.first_article}`}>{articleBySlug(r.first_article)!.title}</Link> : r.first_article) : "—"}</td>
                  <td className="p-3">{r.marketing_consent_at ? "ticked" : "no"}</td>
                  <td className="p-3"><form action={removeReader}><input type="hidden" name="id" value={r.id} /><button className="text-xs text-red-700 underline" type="submit" data-testid="reader-delete">Delete</button></form></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PortalShell>
  );
}
