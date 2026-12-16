import { headers } from "next/headers";
import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { AGENTS, AgentReports, AgentTasks, AgentTokens, METRIC_LABELS, agentByKey, agentStatus, metricsOf, type AgentTaskRow } from "@/lib/agents";
import { setAgentTaskStatus, revokeAgentKey } from "@/lib/actions/agents";
import AgentKeyForm from "@/components/AgentKeyForm";
import AgentTaskForm from "@/components/AgentTaskForm";
import { ExtLink, HealthPill, Pill, THEME, When } from "@/components/AgentBits";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

const TEAM_LABEL = { sales: "Sales", marketing: "Marketing", director: "Sales director" } as const;

const taskTone = (s: AgentTaskRow["status"]) => (s === "done" ? "green" : s === "blocked" ? "red" : s === "cancelled" ? "grey" : s === "in_progress" ? "blue" : "amber") as "green" | "red" | "grey" | "blue" | "amber";

export default async function AgentsPage() {
  const session = await requireSuperAdminSession();
  const [latest, counts, tasks, activity, keys] = await Promise.all([
    AgentReports.latestPerAgent(),
    AgentTasks.counts(),
    AgentTasks.list({ statuses: ["open", "in_progress", "blocked", "done", "cancelled"] }),
    AgentReports.recent(40),
    AgentTokens.list(),
  ]);
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "skillacademies.ai";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  const base = `${proto}://${host}/api/agents`;
  const now = Date.now();
  const activeTasks = tasks.filter((t) => ["open", "in_progress", "blocked"].includes(t.status));
  const finishedTasks = tasks.filter((t) => t.status === "done" || t.status === "cancelled").slice(0, 15);
  const liveKeys = keys.filter((k) => !k.revoked_at);

  return (
    <PortalShell brandName="SkillsAcademy.ai" brandTag="Platform Admin" themeStyle={THEME} navItems={SUPER_ADMIN_NAV()} activeHref={saHref("/super-admin/agents")} userName={session.name} userRoleLabel="Super Admin" logoutRedirect={saHref("/super-admin/login")}>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Agents</h1>
      <p className="text-gray-500 text-sm mb-8">The sales and marketing agents report here after every run. You assign them tasks, and they draft only: nothing is sent or posted until you approve it.</p>

      {liveKeys.length === 0 && (
        <div className="mb-8 rounded-lg border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-900" data-testid="agents-no-key">
          <strong>No agent key yet.</strong> The agents can&apos;t report here until you make one in &ldquo;Connect the agents&rdquo; below.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 mb-10" data-testid="agent-cards">
        {AGENTS.map((a) => {
          const r = latest[a.key];
          const st = agentStatus(a, r, now);
          const c = counts[a.key] ?? { open: 0, blocked: 0, done: 0 };
          return (
            <div key={a.key} className="app-card p-5 grid gap-2" data-testid={`agent-card-${a.key}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-gray-900">{a.name}</h2>
                  <div className="text-[11px] text-gray-400 uppercase tracking-wide">{TEAM_LABEL[a.team]} · {a.schedule}</div>
                </div>
                <HealthPill health={st.health}>{st.label}</HealthPill>
              </div>
              <p className="text-sm text-gray-600">{a.does}</p>
              <div className="text-xs text-gray-500">Last report: <When iso={st.lastReportAt} /></div>
              {r && (
                <div className="text-sm text-gray-800 border-t border-gray-100 pt-2">
                  <div className="font-medium">{r.title}</div>
                  {r.summary && <p className="text-gray-600 text-xs mt-1 whitespace-pre-line">{r.summary.length > 280 ? r.summary.slice(0, 280) + "…" : r.summary}</p>}
                  <div className="text-xs mt-1"><ExtLink href={r.link}>Open the full report</ExtLink></div>
                </div>
              )}
              <div className="text-xs text-gray-500 border-t border-gray-100 pt-2">
                Tasks: <strong>{c.open}</strong> open{c.blocked > 0 && <>, <strong className="text-red-700">{c.blocked} blocked</strong></>}, {c.done} done
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-8 lg:grid-cols-2 mb-10">
        <section className="app-card p-6" data-testid="assign-task">
          <h2 className="font-semibold text-gray-900 mb-1">Assign a task</h2>
          <p className="text-xs text-gray-500 mb-4">The agent reads its tasks at the start of each run, does what it safely can (research and drafts), and reports back done or blocked.</p>
          <AgentTaskForm agents={AGENTS.map((a) => ({ key: a.key, name: a.name }))} />
        </section>

        <section className="app-card p-6" data-testid="connect-agents">
          <h2 className="font-semibold text-gray-900 mb-1">Connect the agents</h2>
          <p className="text-xs text-gray-500 mb-4">Agents report to <code>{base}</code> using a key. Make one, then paste it into each scheduled agent (or give it to Claude to add for you).</p>
          <AgentKeyForm />
          <div className="mt-5 text-sm">
            {keys.length === 0 ? <p className="text-gray-500">No keys yet.</p> : (
              <table className="w-full text-left">
                <thead className="text-xs text-gray-500"><tr><th className="py-1 pr-2">Key</th><th className="pr-2">Last used</th><th /></tr></thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id} className="border-t border-gray-100" data-testid="agent-key-row">
                      <td className="py-2 pr-2"><div className="font-medium">{k.label}</div><code className="text-[11px] text-gray-500">{k.token_hint}</code></td>
                      <td className="pr-2 text-xs text-gray-500">{k.revoked_at ? <Pill tone="grey">Revoked</Pill> : <When iso={k.last_used_at} />}</td>
                      <td className="text-right">
                        {!k.revoked_at && (
                          <form action={revokeAgentKey}><input type="hidden" name="id" value={k.id} /><button className="text-xs font-semibold text-red-700 underline" data-testid="agent-key-revoke">Revoke</button></form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      <section className="app-card p-6 mb-10" data-testid="task-list">
        <h2 className="font-semibold text-gray-900 mb-4">Tasks</h2>
        {activeTasks.length === 0 && <p className="text-sm text-gray-500 mb-2">No open tasks. Assign one above.</p>}
        <div className="grid gap-3">
          {[...activeTasks, ...finishedTasks].map((t) => (
            <div key={t.id} className="border border-gray-100 rounded-md p-3 text-sm" data-testid="task-row">
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div className="font-medium text-gray-900">{t.title}</div>
                <div className="flex items-center gap-2">
                  {t.priority === "high" && <Pill tone="red">High</Pill>}
                  <Pill tone={taskTone(t.status)}>{t.status.replace("_", " ")}</Pill>
                </div>
              </div>
              <div className="text-xs text-gray-500 mt-1">
                {agentByKey(t.agent_key)?.name ?? t.agent_key}
                {t.due_date && <> · due {formatDate(t.due_date)}</>}
                {" · "}{t.seen_at ? <>picked up <When iso={t.seen_at} /></> : "not picked up yet"}
              </div>
              {t.details && <p className="text-xs text-gray-600 mt-1 whitespace-pre-line">{t.details}</p>}
              {t.agent_note && <p className="text-xs mt-1 text-gray-800"><strong>Agent:</strong> {t.agent_note}</p>}
              <div className="flex gap-3 mt-2">
                {(t.status === "open" || t.status === "in_progress" || t.status === "blocked") && (
                  <>
                    <form action={setAgentTaskStatus}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="status" value="done" /><button className="text-xs font-semibold underline">Mark done</button></form>
                    <form action={setAgentTaskStatus}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="status" value="cancelled" /><button className="text-xs font-semibold underline text-red-700" data-testid="task-cancel">Cancel</button></form>
                  </>
                )}
                {(t.status === "done" || t.status === "cancelled") && (
                  <form action={setAgentTaskStatus}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="status" value="open" /><button className="text-xs font-semibold underline">Reopen</button></form>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="app-card p-6" data-testid="activity-log">
        <h2 className="font-semibold text-gray-900 mb-4">Activity</h2>
        {activity.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing yet. Reports appear here as soon as an agent sends one.</p>
        ) : (
          <div className="grid gap-2">
            {activity.map((r) => (
              <div key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 text-sm border-b border-gray-100 pb-2 last:border-0" data-testid="activity-row">
                <div className="w-24 shrink-0 text-xs text-gray-400"><When iso={r.created_at} /></div>
                <div className="w-44 shrink-0 text-xs font-medium text-gray-600">{agentByKey(r.agent_key)?.name ?? r.agent_key}</div>
                <div className="min-w-0 flex-1">
                  <span className="text-gray-900">{r.title}</span>{" "}
                  {r.status !== "ok" && <Pill tone={r.status === "failed" ? "red" : "amber"}>{r.status}</Pill>}
                  {Object.keys(metricsOf(r)).length > 0 && <p className="text-xs text-gray-600">{Object.entries(metricsOf(r)).map(([k, v]) => `${METRIC_LABELS[k]} ${v}`).join(" · ")}</p>}
                  {r.summary && <p className="text-xs text-gray-500 whitespace-pre-line">{r.summary.length > 240 ? r.summary.slice(0, 240) + "…" : r.summary}</p>}
                  <div className="text-xs"><ExtLink href={r.link}>Open</ExtLink></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </PortalShell>
  );
}
