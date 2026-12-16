// AI agents that report to the Super Admin (Pass 95). The scheduled agents (three sales agents, the sales director and the
// marketing director) call /api/agents/* with an access key. This file holds who the agents are, how their status is worked
// out, the key handling and every database query for reports, tasks and market findings.
import crypto from "node:crypto";
import { exec, queryAll, queryOne, newId, nowIso } from "@/lib/db";

// ---------- who the agents are ----------
export type AgentTeam = "sales" | "marketing" | "director";

export interface AgentInfo {
  key: string;
  name: string;
  team: AgentTeam;
  does: string;
  schedule: string;
  /** Scheduled-task id, for the owner's reference. */
  triggerId: string;
  /** Days between runs; used to decide whether a report is overdue. */
  everyDays: number;
  /** First day the agent does real work (YYYY-MM-DD, UK time). */
  startsOn: string;
}

export const AGENTS: AgentInfo[] = [
  { key: "prospect_pack", name: "Prospect pack", team: "sales", does: "Finds and researches new prospects and drafts outreach for your approval.", schedule: "Sundays, evening", triggerId: "trig_013GaYzjz7w2UTSFNcbf7Tfx", everyDays: 7, startsOn: "2027-01-04" },
  { key: "tender_watch", name: "Tender and funding watch", team: "sales", does: "Watches public tenders and funding calls that fit an academy.", schedule: "Mondays, morning", triggerId: "trig_01QyNs2kWRYaVvJBqdJcq86Y", everyDays: 7, startsOn: "2027-01-04" },
  { key: "pipeline_review", name: "Pipeline and follow-up review", team: "sales", does: "Reviews the pipeline and drafts follow-ups and trial check-ins.", schedule: "Fridays, afternoon", triggerId: "trig_01JABfU3WUVFqmUvQRLc9vWp", everyDays: 7, startsOn: "2027-01-04" },
  { key: "sales_director", name: "Sales director", team: "director", does: "Oversees the three sales agents and the 2 to 5 sales a month target.", schedule: "Mondays, morning", triggerId: "trig_01CcUCVUvbXWEo6FTTEEGmcY", everyDays: 7, startsOn: "2027-01-04" },
  { key: "marketing_director", name: "Marketing director", team: "marketing", does: "Plans and drafts the LinkedIn posts and writes the market analysis.", schedule: "Sundays, evening", triggerId: "trig_01RXTPj8ZWWQgNk2rf9mSXdk", everyDays: 7, startsOn: "2027-01-03" },
];

export const AGENT_KEYS = AGENTS.map((a) => a.key);
export const agentByKey = (key: string): AgentInfo | undefined => AGENTS.find((a) => a.key === key);

export const SALES_FLOOR_PER_MONTH = 2;
export const SALES_STRETCH_PER_MONTH = 5;

// ---------- allowed values ----------
export const REPORT_KINDS = ["run", "sales", "marketing", "note"] as const;
export const REPORT_STATUSES = ["ok", "warn", "failed"] as const;
export const TASK_PRIORITIES = ["low", "normal", "high"] as const;
export const TASK_STATUSES = ["open", "in_progress", "blocked", "done", "cancelled"] as const;
/** What an agent may set on a task. Cancelling and reopening are the Super Admin's. */
export const AGENT_TASK_STATUSES = ["in_progress", "blocked", "done"] as const;
export const SEGMENTS = ["business", "charity", "public", "general"] as const;
export const IMPACTS = ["high", "medium", "low"] as const;

export type ReportKind = (typeof REPORT_KINDS)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Segment = (typeof SEGMENTS)[number];
export type Impact = (typeof IMPACTS)[number];

/** The only numbers an agent may report. Anything else is dropped. */
export const SALES_METRICS = ["new_prospects", "drafts_ready", "approved", "contacted", "replied", "demos_booked", "trials", "won", "tenders_found"] as const;
export const MARKETING_METRICS = ["posts_drafted", "posts_scheduled", "posts_published", "impressions", "reactions", "comments", "clicks", "followers"] as const;
export const ALL_METRICS: readonly string[] = [...SALES_METRICS, ...MARKETING_METRICS];

export const METRIC_LABELS: Record<string, string> = {
  new_prospects: "New prospects",
  drafts_ready: "Drafts ready",
  approved: "Approved",
  contacted: "Contacted",
  replied: "Replied",
  demos_booked: "Demos booked",
  trials: "Trials",
  won: "Won",
  tenders_found: "Tenders found",
  posts_drafted: "Posts drafted",
  posts_scheduled: "Posts scheduled",
  posts_published: "Posts published",
  impressions: "Impressions",
  reactions: "Reactions",
  comments: "Comments",
  clicks: "Clicks",
  followers: "Followers",
};

// ---------- cleaning what comes in ----------
const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\u0000/g, "").trim().slice(0, max) : "");

/** Only absolute http(s) links are kept, so a report can never plant a javascript: address. */
export function safeUrl(v: unknown): string | null {
  const s = clip(v, 500);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString().slice(0, 500) : null;
  } catch {
    return null;
  }
}

function pickOne<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function cleanMetrics(input: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!ALL_METRICS.includes(k)) continue;
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    if (Number.isFinite(n) && n >= 0 && n <= 1_000_000_000) out[k] = Math.round(n);
  }
  return out;
}

export interface CleanReport {
  agent_key: string;
  kind: ReportKind;
  title: string;
  summary: string;
  status: ReportStatus;
  link: string | null;
  metrics: Record<string, number>;
}

export function cleanReport(body: unknown): { ok: true; report: CleanReport } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send a JSON object." };
  const b = body as Record<string, unknown>;
  const agent = clip(b.agent, 60);
  if (!agentByKey(agent)) return { ok: false, error: `Unknown agent. Use one of: ${AGENT_KEYS.join(", ")}.` };
  const title = clip(b.title, 200);
  if (!title) return { ok: false, error: "A report needs a title." };
  return {
    ok: true,
    report: {
      agent_key: agent,
      kind: pickOne(b.kind, REPORT_KINDS, "run"),
      title,
      summary: clip(b.summary, 4000),
      status: pickOne(b.status, REPORT_STATUSES, "ok"),
      link: safeUrl(b.link),
      metrics: cleanMetrics(b.metrics),
    },
  };
}

export interface CleanInsight {
  segment: Segment;
  topic: string;
  headline: string;
  detail: string;
  impact: Impact;
  source_url: string | null;
}

export function cleanInsights(body: unknown): { ok: true; agent_key: string; items: CleanInsight[] } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send a JSON object." };
  const b = body as Record<string, unknown>;
  const agent = clip(b.agent, 60);
  if (!agentByKey(agent)) return { ok: false, error: `Unknown agent. Use one of: ${AGENT_KEYS.join(", ")}.` };
  if (!Array.isArray(b.items) || b.items.length === 0) return { ok: false, error: "Send items: a list of findings." };
  const items: CleanInsight[] = [];
  for (const raw of b.items.slice(0, 20)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const headline = clip(r.headline, 200);
    if (!headline) continue;
    items.push({
      segment: pickOne(r.segment, SEGMENTS, "general"),
      topic: clip(r.topic, 120) || "General",
      headline,
      detail: clip(r.detail, 3000),
      impact: pickOne(r.impact, IMPACTS, "medium"),
      source_url: safeUrl(r.source_url),
    });
  }
  if (items.length === 0) return { ok: false, error: "No usable findings: each needs a headline." };
  return { ok: true, agent_key: agent, items };
}

// ---------- access keys ----------
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export interface AgentTokenRow {
  id: string;
  label: string;
  token_hash: string;
  token_hint: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export const AgentTokens = {
  /** Makes a new key. The full key is returned once and never stored (only its hash). */
  async create(label: string): Promise<{ id: string; token: string }> {
    const token = `sa_agent_${crypto.randomBytes(32).toString("base64url")}`;
    const id = newId();
    await exec("INSERT INTO agent_tokens (id, label, token_hash, token_hint, created_at) VALUES ($1,$2,$3,$4,$5)", [
      id,
      clip(label, 80) || "Agents",
      hashToken(token),
      `${token.slice(0, 13)}…${token.slice(-4)}`,
      nowIso(),
    ]);
    return { id, token };
  },
  async list(): Promise<AgentTokenRow[]> {
    return queryAll<AgentTokenRow>("SELECT * FROM agent_tokens ORDER BY created_at DESC");
  },
  async revoke(id: string): Promise<void> {
    await exec("UPDATE agent_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL", [id, nowIso()]);
  },
  /** True when the key is genuine and not revoked. Notes the time it was last used (at most once a minute). */
  async verify(token: string | null | undefined): Promise<boolean> {
    if (!token || !token.startsWith("sa_agent_") || token.length > 200) return false;
    const row = await queryOne<AgentTokenRow>("SELECT * FROM agent_tokens WHERE token_hash = $1 AND revoked_at IS NULL", [hashToken(token)]);
    if (!row) return false;
    const last = row.last_used_at ? new Date(row.last_used_at).getTime() : 0;
    if (Date.now() - last > 60_000) await exec("UPDATE agent_tokens SET last_used_at = $2 WHERE id = $1", [row.id, nowIso()]).catch(() => undefined);
    return true;
  },
};

export function bearerFrom(header: string | null | undefined): string | null {
  const h = header || "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
}

// ---------- reports ----------
export interface AgentReportRow {
  id: string;
  agent_key: string;
  kind: ReportKind;
  title: string;
  summary: string;
  status: ReportStatus;
  link: string | null;
  metrics_json: string;
  created_at: string;
}

export const metricsOf = (r: Pick<AgentReportRow, "metrics_json">): Record<string, number> => {
  try {
    return cleanMetrics(JSON.parse(r.metrics_json));
  } catch {
    return {};
  }
};

const KEEP_REPORTS = 1500;
const KEEP_INSIGHTS = 600;

export const AgentReports = {
  async add(r: CleanReport): Promise<string> {
    const id = newId();
    await exec(
      "INSERT INTO agent_reports (id, agent_key, kind, title, summary, status, link, metrics_json, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [id, r.agent_key, r.kind, r.title, r.summary, r.status, r.link, JSON.stringify(r.metrics), nowIso()]
    );
    await exec("DELETE FROM agent_reports WHERE id IN (SELECT id FROM agent_reports ORDER BY created_at DESC OFFSET $1)", [KEEP_REPORTS]).catch(() => undefined);
    return id;
  },
  async recent(limit = 40, agentKey?: string): Promise<AgentReportRow[]> {
    return agentKey
      ? queryAll<AgentReportRow>("SELECT * FROM agent_reports WHERE agent_key = $1 ORDER BY created_at DESC LIMIT $2", [agentKey, limit])
      : queryAll<AgentReportRow>("SELECT * FROM agent_reports ORDER BY created_at DESC LIMIT $1", [limit]);
  },
  async latestPerAgent(): Promise<Record<string, AgentReportRow>> {
    const rows = await queryAll<AgentReportRow>("SELECT DISTINCT ON (agent_key) * FROM agent_reports ORDER BY agent_key, created_at DESC");
    return Object.fromEntries(rows.map((r) => [r.agent_key, r]));
  },
  async ofKind(kind: ReportKind, limit = 12): Promise<AgentReportRow[]> {
    return queryAll<AgentReportRow>("SELECT * FROM agent_reports WHERE kind = $1 ORDER BY created_at DESC LIMIT $2", [kind, limit]);
  },
  async since(iso: string, kind: ReportKind): Promise<AgentReportRow[]> {
    return queryAll<AgentReportRow>("SELECT * FROM agent_reports WHERE kind = $1 AND created_at >= $2 ORDER BY created_at DESC", [kind, iso]);
  },
};

// ---------- status of each agent ----------
export type AgentHealth = "not_started" | "waiting" | "on_schedule" | "overdue" | "failed" | "attention";

export interface AgentStatus {
  health: AgentHealth;
  label: string;
  lastReportAt: string | null;
}

const ukDate = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

/** Worked out only from the date and the agent's latest report, so it is easy to trust and to test. */
export function agentStatus(agent: AgentInfo, latest: Pick<AgentReportRow, "status" | "created_at"> | undefined, now: number = Date.now()): AgentStatus {
  const today = ukDate(now);
  if (!latest) {
    return today < agent.startsOn
      ? { health: "not_started", label: "Starts " + agent.startsOn, lastReportAt: null }
      : { health: "waiting", label: "No report yet", lastReportAt: null };
  }
  const ageDays = (now - new Date(latest.created_at).getTime()) / 86_400_000;
  if (latest.status === "failed") return { health: "failed", label: "Last run failed", lastReportAt: latest.created_at };
  if (ageDays > agent.everyDays + 2) return { health: "overdue", label: "Overdue", lastReportAt: latest.created_at };
  if (latest.status === "warn") return { health: "attention", label: "Needs attention", lastReportAt: latest.created_at };
  return { health: "on_schedule", label: "On schedule", lastReportAt: latest.created_at };
}

// ---------- tasks ----------
export interface AgentTaskRow {
  id: string;
  agent_key: string;
  title: string;
  details: string;
  priority: TaskPriority;
  due_date: string | null;
  status: TaskStatus;
  agent_note: string | null;
  seen_at: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

const validDate = (v: unknown): string | null => {
  const s = clip(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime()) ? s : null;
};

export const AgentTasks = {
  async create(input: { agent_key: string; title: string; details?: string; priority?: string; due_date?: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    if (!agentByKey(input.agent_key)) return { ok: false, error: "Choose an agent." };
    const title = clip(input.title, 200);
    if (!title) return { ok: false, error: "Give the task a title." };
    const id = newId();
    const now = nowIso();
    await exec(
      "INSERT INTO agent_tasks (id, agent_key, title, details, priority, due_date, status, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$7)",
      [id, input.agent_key, title, clip(input.details, 3000), pickOne(input.priority, TASK_PRIORITIES, "normal"), validDate(input.due_date), now]
    );
    return { ok: true, id };
  },
  async list(opts: { agentKey?: string; statuses?: readonly string[] } = {}): Promise<AgentTaskRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.agentKey) { params.push(opts.agentKey); where.push(`agent_key = $${params.length}`); }
    if (opts.statuses?.length) { params.push([...opts.statuses]); where.push(`status = ANY($${params.length}::text[])`); }
    return queryAll<AgentTaskRow>(
      `SELECT * FROM agent_tasks ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, due_date NULLS LAST, created_at DESC LIMIT 300`,
      params
    );
  },
  /** What an agent is asked to do now. Marks each task as seen the first time it is fetched. */
  async fetchForAgent(agentKey: string): Promise<AgentTaskRow[]> {
    const rows = await AgentTasks.list({ agentKey, statuses: ["open", "in_progress", "blocked"] });
    const now = nowIso();
    await exec("UPDATE agent_tasks SET seen_at = $2 WHERE agent_key = $1 AND seen_at IS NULL AND status IN ('open','in_progress','blocked')", [agentKey, now]).catch(() => undefined);
    return rows.map((r) => ({ ...r, seen_at: r.seen_at ?? now }));
  },
  /** An agent reporting on a task. It can only touch its own tasks, and cannot reopen a task the owner cancelled. */
  async agentUpdate(id: string, agentKey: string, status: unknown, note: unknown): Promise<{ ok: true } | { ok: false; error: string; code: number }> {
    const s = typeof status === "string" ? status : "";
    if (!(AGENT_TASK_STATUSES as readonly string[]).includes(s)) return { ok: false, error: `status must be one of: ${AGENT_TASK_STATUSES.join(", ")}.`, code: 400 };
    const row = await queryOne<AgentTaskRow>("SELECT * FROM agent_tasks WHERE id = $1", [id]);
    if (!row || row.agent_key !== agentKey) return { ok: false, error: "Task not found for this agent.", code: 404 };
    if (row.status === "cancelled") return { ok: false, error: "This task was cancelled by the Super Admin.", code: 409 };
    const now = nowIso();
    await exec("UPDATE agent_tasks SET status = $2, agent_note = $3, updated_at = $4, completed_at = $5 WHERE id = $1", [id, s, clip(note, 2000) || row.agent_note, now, s === "done" ? now : null]);
    return { ok: true };
  },
  async adminSetStatus(id: string, status: string): Promise<void> {
    if (!(["cancelled", "open", "done"] as string[]).includes(status)) return;
    const now = nowIso();
    await exec("UPDATE agent_tasks SET status = $2, updated_at = $3, completed_at = $4 WHERE id = $1", [id, status, now, status === "done" ? now : null]);
  },
  async counts(): Promise<Record<string, { open: number; blocked: number; done: number }>> {
    const rows = await queryAll<{ agent_key: string; status: string; n: number }>("SELECT agent_key, status, count(*)::int AS n FROM agent_tasks GROUP BY agent_key, status");
    const out: Record<string, { open: number; blocked: number; done: number }> = {};
    for (const r of rows) {
      const c = (out[r.agent_key] ??= { open: 0, blocked: 0, done: 0 });
      if (r.status === "open" || r.status === "in_progress") c.open += r.n;
      else if (r.status === "blocked") c.blocked += r.n;
      else if (r.status === "done") c.done += r.n;
    }
    return out;
  },
};

// ---------- market analysis ----------
export interface MarketInsightRow {
  id: string;
  agent_key: string;
  segment: Segment;
  topic: string;
  headline: string;
  detail: string;
  impact: Impact;
  source_url: string | null;
  created_at: string;
}

export const MarketInsights = {
  async addMany(agentKey: string, items: CleanInsight[]): Promise<number> {
    const now = nowIso();
    for (const i of items) {
      await exec(
        "INSERT INTO market_insights (id, agent_key, segment, topic, headline, detail, impact, source_url, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [newId(), agentKey, i.segment, i.topic, i.headline, i.detail, i.impact, i.source_url, now]
      );
    }
    await exec("DELETE FROM market_insights WHERE id IN (SELECT id FROM market_insights ORDER BY created_at DESC OFFSET $1)", [KEEP_INSIGHTS]).catch(() => undefined);
    return items.length;
  },
  async list(segment?: string, limit = 80): Promise<MarketInsightRow[]> {
    return (SEGMENTS as readonly string[]).includes(segment || "")
      ? queryAll<MarketInsightRow>("SELECT * FROM market_insights WHERE segment = $1 ORDER BY created_at DESC, CASE impact WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END LIMIT $2", [segment, limit])
      : queryAll<MarketInsightRow>("SELECT * FROM market_insights ORDER BY created_at DESC, CASE impact WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END LIMIT $1", [limit]);
  },
};
