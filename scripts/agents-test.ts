// Agents reporting to the Super Admin (Pass 95): keys, the three API routes, cleaning of what agents send, task rules, status
// and pace maths, and platform sales figures. Run with: DATABASE_URL=postgres://... npx tsx scripts/agents-test.ts (fresh database).
import { NextRequest } from "next/server";
import { ensureSchema, exec, newId, queryOne } from "../lib/db";
import { ensureSeed } from "../lib/seed";
import { AGENTS, AgentTokens, AgentReports, AgentTasks, MarketInsights, agentStatus, cleanReport, cleanInsights, cleanMetrics, safeUrl, bearerFrom, metricsOf } from "../lib/agents";
import { monthPace, lastMonths, platformSales } from "../lib/agentPerformance";
import { SUPER_ADMIN_NAV } from "../lib/nav";
import { POST as reportPost } from "../app/api/agents/report/route";
import { GET as tasksGet, POST as tasksPost } from "../app/api/agents/tasks/route";
import { POST as marketPost } from "../app/api/agents/market/route";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail && !ok ? " :: " + detail : ""}`);
  if (!ok) failed++;
}

const req = (url: string, method: string, token: string | null, body?: unknown, ip = "9.9.9.9") =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "x-forwarded-for": ip, "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

async function main() {
  await ensureSchema();
  await ensureSeed();

  // ---- cleaning ----
  check("every agent has a unique key and a schedule", new Set(AGENTS.map((a) => a.key)).size === AGENTS.length && AGENTS.every((a) => a.schedule && a.triggerId.startsWith("trig_")));
  check("safeUrl keeps https and drops javascript:/data:", safeUrl("https://a.example/x") !== null && safeUrl("javascript:alert(1)") === null && safeUrl("data:text/html,x") === null && safeUrl("nonsense") === null);
  check("metrics: only known names, whole non-negative numbers", JSON.stringify(cleanMetrics({ won: "2", replied: 3.6, evil: 9, trials: -1, clicks: "abc", impressions: 1e12 })) === JSON.stringify({ won: 2, replied: 4 }));
  check("a report needs a known agent and a title", !cleanReport({ agent: "nope", title: "x" }).ok && !cleanReport({ agent: "prospect_pack", title: " " }).ok && cleanReport("x" as never).ok === false);
  const cr = cleanReport({ agent: "prospect_pack", title: "T".repeat(500), summary: "S".repeat(9000), kind: "weird", status: "weird", link: "javascript:x" });
  check("a report is clipped and unknown kind/status fall back", cr.ok && cr.report.title.length === 200 && cr.report.summary.length === 4000 && cr.report.kind === "run" && cr.report.status === "ok" && cr.report.link === null);
  check("findings need a headline and are capped at 20", !cleanInsights({ agent: "marketing_director", items: [{ topic: "x" }] }).ok && (() => { const c = cleanInsights({ agent: "marketing_director", items: Array.from({ length: 30 }, (_, i) => ({ headline: "h" + i, segment: "bogus", impact: "bogus" })) }); return c.ok && c.items.length === 20 && c.items[0].segment === "general" && c.items[0].impact === "medium"; })());
  check("bearerFrom reads the header", bearerFrom("Bearer abc") === "abc" && bearerFrom("bearer abc") === "abc" && bearerFrom("Basic abc") === null && bearerFrom(null) === null);

  // ---- keys ----
  const k = await AgentTokens.create("Test key");
  check("a key starts sa_agent_ and only a hash is stored", k.token.startsWith("sa_agent_") && !!(await queryOne("SELECT 1 FROM agent_tokens WHERE token_hash <> $1 AND id = $2", [k.token, k.id])) && !(await queryOne("SELECT 1 FROM agent_tokens WHERE token_hash = $1", [k.token])));
  check("the key verifies; a wrong one does not", (await AgentTokens.verify(k.token)) && !(await AgentTokens.verify(k.token + "x")) && !(await AgentTokens.verify("sa_agent_")) && !(await AgentTokens.verify(null)));
  const used = await queryOne<{ last_used_at: string | null }>("SELECT last_used_at FROM agent_tokens WHERE id = $1", [k.id]);
  check("using a key records when", !!used?.last_used_at);

  // ---- report route ----
  let r = await reportPost(req("/api/agents/report", "POST", null, { agent: "prospect_pack", title: "x" }));
  check("no key -> 401", r.status === 401);
  r = await reportPost(req("/api/agents/report", "POST", "sa_agent_wrong", { agent: "prospect_pack", title: "x" }));
  check("wrong key -> 401", r.status === 401);
  r = await reportPost(req("/api/agents/report", "POST", k.token, "{not json"));
  check("bad JSON -> 400", r.status === 400);
  r = await reportPost(req("/api/agents/report", "POST", k.token, { agent: "ghost", title: "x" }));
  check("unknown agent -> 400", r.status === 400);
  r = await reportPost(req("/api/agents/report", "POST", k.token, "x".repeat(150_000)));
  check("oversized body -> 413", r.status === 413);
  r = await reportPost(req("/api/agents/report", "POST", k.token, { agent: "sales_director", kind: "sales", title: "Weekly sales brief 4 Jan", summary: "ok", link: "https://claude.ai/artifact/x", metrics: { contacted: 20, replied: 3, trials: 1, won: 0, hacker: 5 } }));
  const rj = await r.json();
  check("a good report is accepted", r.status === 200 && rj.ok === true && !!rj.id);
  const stored = (await AgentReports.recent(5, "sales_director"))[0];
  check("it is stored with cleaned metrics", stored?.title === "Weekly sales brief 4 Jan" && JSON.stringify(metricsOf(stored)) === JSON.stringify({ contacted: 20, replied: 3, trials: 1, won: 0 }));

  // ---- wrong-key throttle ----
  for (let i = 0; i < 31; i++) await reportPost(req("/api/agents/report", "POST", "sa_agent_nope", {}, "7.7.7.7"));
  r = await reportPost(req("/api/agents/report", "POST", "sa_agent_nope", {}, "7.7.7.7"));
  check("many wrong keys from one address are throttled (429)", r.status === 429);
  r = await reportPost(req("/api/agents/report", "POST", k.token, { agent: "prospect_pack", title: "still fine" }, "8.8.8.8"));
  check("other addresses are not affected", r.status === 200);

  // ---- tasks ----
  const t1 = await AgentTasks.create({ agent_key: "prospect_pack", title: "Find 10 charities", details: "North West", priority: "high", due_date: "2027-01-15" });
  const t2 = await AgentTasks.create({ agent_key: "tender_watch", title: "Other agent's job" });
  check("tasks need an agent and a title", !(await AgentTasks.create({ agent_key: "ghost", title: "x" })).ok && !(await AgentTasks.create({ agent_key: "prospect_pack", title: "  " })).ok && t1.ok && t2.ok);
  r = await tasksGet(req("/api/agents/tasks?agent=prospect_pack", "GET", null));
  check("fetching tasks needs a key", r.status === 401);
  r = await tasksGet(req("/api/agents/tasks?agent=ghost", "GET", k.token));
  check("fetching tasks needs a known agent", r.status === 400);
  r = await tasksGet(req("/api/agents/tasks?agent=prospect_pack", "GET", k.token));
  let tj = await r.json();
  check("an agent sees only its own open tasks", r.status === 200 && tj.tasks.length === 1 && tj.tasks[0].title === "Find 10 charities" && tj.tasks[0].priority === "high" && tj.tasks[0].due_date === "2027-01-15");
  const seen = await queryOne<{ seen_at: string | null }>("SELECT seen_at FROM agent_tasks WHERE id = $1", [(t1 as { id: string }).id]);
  check("a task is marked picked up when fetched", !!seen?.seen_at);
  const id1 = (t1 as { id: string }).id;
  const id2 = (t2 as { id: string }).id;
  r = await tasksPost(req("/api/agents/tasks", "POST", k.token, { agent: "prospect_pack", id: id2, status: "done" }));
  check("an agent cannot touch another agent's task (404)", r.status === 404);
  r = await tasksPost(req("/api/agents/tasks", "POST", k.token, { agent: "prospect_pack", id: id1, status: "cancelled" }));
  check("an agent cannot cancel or reopen (400)", r.status === 400);
  r = await tasksPost(req("/api/agents/tasks", "POST", k.token, { agent: "prospect_pack", id: id1, status: "blocked", note: "Need a list of regions" }));
  check("an agent can mark blocked with a note", r.status === 200);
  r = await tasksGet(req("/api/agents/tasks?agent=prospect_pack", "GET", k.token));
  tj = await r.json();
  check("a blocked task is still offered, with the note", tj.tasks.length === 1 && tj.tasks[0].status === "blocked" && tj.tasks[0].note === "Need a list of regions");
  r = await tasksPost(req("/api/agents/tasks", "POST", k.token, { agent: "prospect_pack", id: id1, status: "done", note: "Done: see doc" }));
  const row = await queryOne<{ status: string; completed_at: string | null }>("SELECT status, completed_at FROM agent_tasks WHERE id = $1", [id1]);
  check("done sets the completion time", r.status === 200 && row?.status === "done" && !!row.completed_at);
  r = await tasksGet(req("/api/agents/tasks?agent=prospect_pack", "GET", k.token));
  check("done tasks are no longer offered", (await r.json()).tasks.length === 0);
  await AgentTasks.adminSetStatus(id2, "cancelled");
  r = await tasksPost(req("/api/agents/tasks", "POST", k.token, { agent: "tender_watch", id: id2, status: "done" }));
  check("an agent cannot revive a task the owner cancelled (409)", r.status === 409);
  await AgentTasks.adminSetStatus(id2, "open");
  check("the owner can reopen it", (await AgentTasks.list({ agentKey: "tender_watch", statuses: ["open"] })).length === 1);
  await AgentTasks.adminSetStatus(id2, "blocked");
  check("the owner cannot set arbitrary statuses", (await AgentTasks.list({ agentKey: "tender_watch", statuses: ["open"] })).length === 1);
  const counts = await AgentTasks.counts();
  check("counts per agent", counts.prospect_pack?.done === 1 && counts.tender_watch?.open === 1);

  // ---- market route ----
  r = await marketPost(req("/api/agents/market", "POST", k.token, { agent: "marketing_director", items: [{ headline: "Care providers need mandatory-training records", segment: "business", impact: "high", topic: "Demand", source_url: "https://example.org/x", detail: "<script>alert(1)</script>" }, { headline: "Bad link", source_url: "javascript:alert(1)" }] }));
  check("findings are accepted", r.status === 200 && (await r.json()).saved === 2);
  const list = await MarketInsights.list();
  check("findings keep text as text and drop bad links", list.length === 2 && list.some((i) => i.detail.includes("<script>")) && list.every((i) => i.source_url === null || i.source_url.startsWith("https://")));
  check("filter by segment", (await MarketInsights.list("business")).length === 1 && (await MarketInsights.list("charity")).length === 0 && (await MarketInsights.list("bogus")).length === 2);

  // ---- revoking ----
  await AgentTokens.revoke(k.id);
  r = await reportPost(req("/api/agents/report", "POST", k.token, { agent: "prospect_pack", title: "after revoke" }, "5.5.5.5"));
  check("a revoked key stops working", r.status === 401);

  // ---- status ----
  const A = AGENTS[0];
  const day = (iso: string) => new Date(iso).getTime();
  check("before the start date and no report: not started", agentStatus(A, undefined, day("2026-12-20T12:00:00Z")).health === "not_started");
  check("after the start date and no report: waiting", agentStatus(A, undefined, day("2027-01-06T12:00:00Z")).health === "waiting");
  check("a recent ok report: on schedule", agentStatus(A, { status: "ok", created_at: "2027-01-05T10:00:00Z" }, day("2027-01-08T10:00:00Z")).health === "on_schedule");
  check("a warning report: needs attention", agentStatus(A, { status: "warn", created_at: "2027-01-05T10:00:00Z" }, day("2027-01-08T10:00:00Z")).health === "attention");
  check("a failed report: failed", agentStatus(A, { status: "failed", created_at: "2027-01-05T10:00:00Z" }, day("2027-01-08T10:00:00Z")).health === "failed");
  check("nothing for over a week plus 2 days: overdue", agentStatus(A, { status: "ok", created_at: "2027-01-05T10:00:00Z" }, day("2027-01-16T10:00:00Z")).health === "overdue");

  // ---- pace ----
  const mid = new Date("2027-01-16T12:00:00Z");
  check("0 wins on 16 Jan: behind pace", monthPace(0, mid).pace === "behind");
  check("1 win on 16 Jan: on pace", monthPace(1, mid).pace === "on_pace");
  check("2 wins any time: target met", monthPace(2, new Date("2027-01-03T12:00:00Z")).pace === "met");
  check("0 wins on 2 Jan: not behind yet", monthPace(0, new Date("2027-01-02T12:00:00Z")).pace === "on_pace");
  check("six months, oldest first", JSON.stringify(lastMonths(3, new Date("2027-02-10T00:00:00Z"))) === JSON.stringify(["2026-12", "2027-01", "2027-02"]));

  // ---- platform figures: wins come from real payments, free academies never count ----
  const tpl = await queryOne<{ id: string }>("SELECT id FROM templates LIMIT 1");
  const plan = await queryOne<{ id: string }>("SELECT id FROM subscription_plans LIMIT 1");
  if (tpl && plan) {
    const now = new Date();
    const mk = async (slug: string, status: string, comp: number, invoice: boolean, when = now.toISOString()) => {
      const id = newId();
      await exec(
        `INSERT INTO academies (id, slug, name, sector, template_id, plan_id, subscription_status, trial_ends_at, logo_text, contact_email, is_complimentary, created_at, updated_at)
         VALUES ($1,$2,$2,'charity',$3,$4,$5,$6,'X','x@example.com',$7,$8,$8)`,
        [id, slug, tpl.id, plan.id, status, new Date(Date.now() + 3 * 86_400_000).toISOString(), comp, when]
      );
      if (invoice) await exec("INSERT INTO subscription_invoices (id, academy_id, plan_id, amount_pence, period_start, period_end, created_at) VALUES ($1,$2,$3,5000,$4,$4,$4)", [newId(), id, plan.id, when]);
      return id;
    };
    const before = await platformSales(now);
    await mk("ag-paid", "active", 0, true);
    await mk("ag-trial", "trialing", 0, false);
    await mk("ag-free", "active", 1, true);
    const after = await platformSales(now);
    check("a paying academy counts as a win this month", after.winsThisMonth === before.winsThisMonth + 1);
    check("a complimentary academy never counts, even with an invoice", after.signupsThisMonth === before.signupsThisMonth + 2);
    check("trials and paying are counted", after.trialing === before.trialing + 1 && after.paying === before.paying + 1 && after.trialsEndingSoon === before.trialsEndingSoon + 1);
    check("sector mix is reported", after.sectors.some((s) => s.sector === "charity" && s.academies >= 2));
  } else {
    console.log("SKIP - platform figures (no template/plan seeded)");
  }

  check("the Super Admin menu has Agents, Sales & marketing and Market analysis", ["Agents", "Sales & marketing", "Market analysis"].every((l) => SUPER_ADMIN_NAV().some((n) => n.label === l)));

  console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
