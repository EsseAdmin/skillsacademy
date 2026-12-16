import Link from "next/link";
import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { Pill, THEME, When } from "@/components/AgentBits";
import { Issues, Subscribers, issueSlugs, renderIssue } from "@/lib/newsletter";
import { SITE_ARTICLES } from "@/lib/siteArticles";
import { createIssueDraft, deleteIssueDraft, removeSubscriber, saveIssue, sendIssueAction, sendIssueTestAction } from "@/lib/actions/newsletter";

export const dynamic = "force-dynamic";

export default async function NewsletterAdminPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string; issue?: string }> }) {
  const session = await requireSuperAdminSession();
  const { ok, err, issue: issueId } = await searchParams;
  const [counts, subs, issues, unsent] = await Promise.all([Subscribers.counts(), Subscribers.list(), Issues.list(), Issues.unsentArticles()]);
  const open = issueId ? issues.find((i) => i.id === issueId) : undefined;
  const preview = open ? await renderIssue(open, null) : null;
  const field = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";

  return (
    <PortalShell brandName="SkillsAcademy.ai" brandTag="Platform Admin" themeStyle={THEME} navItems={SUPER_ADMIN_NAV()} activeHref={saHref("/super-admin/newsletter")} userName={session.name} userRoleLabel="Super Admin" logoutRedirect={saHref("/super-admin/login")}>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Newsletter</h1>
      <p className="text-gray-500 text-sm mb-4">A monthly email of the Insights articles. People subscribe on the website and confirm by email. Each month, create a draft: it collects every article that has not been in an issue yet. Nothing is sent to the list until you tick the box and press Send on a draft you have checked.</p>
      {ok && <p className="text-sm text-green-700 mb-3" data-testid="newsletter-ok">{ok}</p>}
      {err && <p className="text-sm text-red-700 mb-3" role="alert" data-testid="newsletter-err">{err}</p>}

      <div className="grid sm:grid-cols-3 gap-3 mb-6" data-testid="newsletter-counts">
        <div className="app-card p-4"><div className="text-2xl font-bold" data-testid="count-active">{counts.active}</div><div className="text-xs text-gray-500">Confirmed subscribers</div></div>
        <div className="app-card p-4"><div className="text-2xl font-bold" data-testid="count-pending">{counts.pending}</div><div className="text-xs text-gray-500">Waiting to confirm</div></div>
        <div className="app-card p-4"><div className="text-2xl font-bold" data-testid="count-unsub">{counts.unsubscribed}</div><div className="text-xs text-gray-500">Unsubscribed</div></div>
      </div>

      <h2 className="font-semibold text-gray-900 mb-2">Issues</h2>
      <div className="app-card p-4 mb-4">
        <p className="text-sm text-gray-600 mb-3" data-testid="unsent-note">{unsent.length === 0 ? "Every article has been in a sent issue." : `${unsent.length} article${unsent.length === 1 ? " has" : "s have"} not been in an issue yet.`}</p>
        <form action={createIssueDraft}><button type="submit" disabled={unsent.length === 0} className="text-sm font-semibold rounded-md px-4 py-2 bg-gray-900 text-white disabled:opacity-50" data-testid="create-issue">Create this month&apos;s draft</button></form>
      </div>

      {issues.length > 0 && (
        <ul className="grid gap-2 mb-6" data-testid="issue-list">
          {issues.map((i) => (
            <li key={i.id} className="app-card p-3 flex flex-wrap items-center gap-3" data-testid="issue-row">
              <Pill tone={i.status === "sent" ? "green" : i.status === "sending" ? "amber" : "grey"}>{i.status}</Pill>
              <Link className="font-medium text-gray-900 underline" href={saHref(`/super-admin/newsletter?issue=${i.id}`)}>{i.subject}</Link>
              <span className="text-xs text-gray-500">{issueSlugs(i).length} article(s){i.sent_at ? <> · sent <When iso={i.sent_at} /> to {i.sent_count}</> : null}{i.failed_count ? ` · ${i.failed_count} failed` : ""}</span>
            </li>
          ))}
        </ul>
      )}

      {open && preview && (
        <div className="app-card p-5 mb-8" data-testid="issue-editor">
          <h3 className="font-semibold text-gray-900 mb-3">{open.status === "draft" ? "Edit draft" : "Issue"}</h3>
          {open.status === "draft" ? (
            <form action={saveIssue} className="grid gap-3 mb-4">
              <input type="hidden" name="id" value={open.id} />
              <label className="text-sm font-medium">Subject<input name="subject" defaultValue={open.subject} maxLength={150} className={field} data-testid="issue-subject" /></label>
              <label className="text-sm font-medium">Opening note<textarea name="intro" defaultValue={open.intro} rows={3} maxLength={2000} className={field} data-testid="issue-intro" /></label>
              <fieldset className="text-sm"><legend className="font-medium mb-1">Articles in this issue</legend>
                {SITE_ARTICLES.map((a) => (
                  <label key={a.slug} className="flex gap-2 items-start mb-1"><input type="checkbox" name="slug" value={a.slug} defaultChecked={issueSlugs(open).includes(a.slug)} /> <span>{a.title}</span></label>
                ))}
              </fieldset>
              <div className="flex gap-3"><button type="submit" className="text-sm font-semibold rounded-md px-4 py-2 bg-gray-900 text-white disabled:opacity-50" data-testid="issue-save">Save</button></div>
            </form>
          ) : null}

          <h4 className="font-medium text-gray-900 mb-2">Preview</h4>
          <div className="border rounded-md p-4 mb-4 bg-white" data-testid="issue-preview" dangerouslySetInnerHTML={{ __html: preview.html }} />

          {open.status !== "sent" && (
            <div className="grid gap-4">
              <form action={sendIssueTestAction} className="flex flex-wrap gap-2 items-end">
                <input type="hidden" name="id" value={open.id} />
                <label className="text-sm font-medium">Send a test copy to<input name="to" type="email" required className={field} data-testid="issue-test-to" /></label>
                <button type="submit" className="text-sm font-semibold border border-gray-300 rounded-md px-3 py-2" data-testid="issue-test-send">Send test</button>
              </form>
              <form action={sendIssueAction} className="border-t pt-4" data-testid="issue-send-form">
                <input type="hidden" name="id" value={open.id} />
                <label className="flex gap-2 items-start text-sm mb-3"><input type="checkbox" name="confirm" data-testid="issue-send-confirm" /> <span>I have checked this issue and want to send it now to all {counts.active} confirmed subscriber{counts.active === 1 ? "" : "s"}. This cannot be undone.</span></label>
                <button type="submit" className="text-sm font-semibold rounded-md px-4 py-2 bg-gray-900 text-white disabled:opacity-50" data-testid="issue-send">{open.status === "sending" ? "Send again to those who did not get it" : "Send to all subscribers"}</button>
              </form>
              {open.status === "draft" && <form action={deleteIssueDraft}><input type="hidden" name="id" value={open.id} /><button type="submit" className="text-xs text-red-700 underline" data-testid="issue-delete">Delete this draft</button></form>}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-4 mb-2 mt-6">
        <h2 className="font-semibold text-gray-900">Subscribers</h2>
        <a href={saHref("/super-admin/newsletter/export")} className="text-sm text-blue-700 underline" data-testid="newsletter-export">Download CSV</a>
      </div>
      {subs.length === 0 ? (
        <div className="app-card p-5 text-sm text-gray-500" data-testid="subscribers-empty">Nobody has subscribed yet.</div>
      ) : (
        <div className="app-card overflow-x-auto">
          <table className="w-full text-sm" data-testid="subscribers-table">
            <thead><tr className="text-left text-xs text-gray-500"><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Status</th><th className="p-3">Signed up on</th><th className="p-3">When</th><th className="p-3"></th></tr></thead>
            <tbody>
              {subs.map((s) => (
                <tr key={s.id} className="border-t" data-testid="subscriber-row">
                  <td className="p-3">{s.name || "—"}</td><td className="p-3">{s.email}</td><td className="p-3">{s.status}</td><td className="p-3">{s.source || "—"}</td><td className="p-3"><When iso={s.consent_at} /></td>
                  <td className="p-3"><form action={removeSubscriber}><input type="hidden" name="id" value={s.id} /><button type="submit" className="text-xs text-red-700 underline">Delete</button></form></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PortalShell>
  );
}
