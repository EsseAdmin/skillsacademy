// AI usage metering and the monthly cap.
//
// Every Anthropic call made for an academy costs real money (the platform
// owner pays per token), so each one is counted against that academy's plan.
// The unit is one *AI action*: a rewrite, a slide deck, a Word handout, an
// exercise sheet, an academy outline, an interactive activity. Usually that is
// one Anthropic API call; a module written as several small calls at once
// (lib/aiModuleContent.ts) is wrapped in meteredGroup() so it still counts as one. The cap resets
// at the start of each calendar month (UTC) and comes from the academy's plan
// (subscription_plans.ai_monthly_limit, editable by the super admin; blank =
// the built-in default below).
//
// How it is wired: tenant code wraps its work in withAiMeter({ academyId,
// ... }, fn). The two places that actually call Anthropic (lib/ai.ts and
// lib/aiModuleContent.ts) run every call through meteredCall(), which looks
// the context up, reserves a usage row *before* calling (atomically refusing
// if the cap is reached), then records the token counts afterwards. Because
// the reservation happens first, parallel calls and retries can't slip past
// the limit by more than the odd request in a race.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";
import { Plans, Academies, type SubscriptionPlan } from "@/lib/queries";
import { takeTopup, topupBalance } from "@/lib/topups";

export type AiSource = "agent" | "generate" | "signup" | "help" | "insights";

export interface AiMeterContext {
  academyId: string;
  userId?: string | null;
  source: AiSource;
  label?: string;
  // Set inside meteredGroup(): the calls made there share ONE reserved action (see below).
  group?: { usageId: string | null; input: number; output: number };
}

const storage = new AsyncLocalStorage<AiMeterContext>();

/** Runs `fn` so every Anthropic call inside it is counted against `ctx.academyId`. */
export function withAiMeter<T>(ctx: AiMeterContext, fn: () => Promise<T>): Promise<T> {
  return storage.run(ctx, fn);
}

export class AiLimitError extends Error {
  readonly used: number;
  readonly limit: number;
  constructor(used: number, limit: number) {
    super(`This academy has used ${used} of its ${limit} AI actions for the month.`);
    this.name = "AiLimitError";
    this.used = used;
    this.limit = limit;
  }
}

export function isAiLimitError(err: unknown): err is AiLimitError {
  return err instanceof AiLimitError || (err as { name?: string } | null)?.name === "AiLimitError";
}

// Built-in monthly caps, used for any plan whose ai_monthly_limit is blank.
export const DEFAULT_AI_LIMITS: Record<string, number> = { starter: 30, growth: 150, enterprise: 600 };
export const FALLBACK_AI_LIMIT = 50;

export function aiLimitForPlan(plan: Pick<SubscriptionPlan, "key" | "ai_monthly_limit"> | undefined | null): number {
  if (!plan) return FALLBACK_AI_LIMIT;
  if (plan.ai_monthly_limit !== null && plan.ai_monthly_limit !== undefined) return Math.max(0, plan.ai_monthly_limit);
  return DEFAULT_AI_LIMITS[plan.key] ?? FALLBACK_AI_LIMIT;
}

/** The monthly allowance for one academy: the Super Admin's override when there is one, otherwise the plan's. */
export function aiLimitForAcademy(academy: { ai_limit_override?: number | null } | undefined | null, plan: Pick<SubscriptionPlan, "key" | "ai_monthly_limit"> | undefined | null): number {
  const o = academy?.ai_limit_override;
  if (o !== null && o !== undefined) return Math.max(0, o);
  return aiLimitForPlan(plan);
}

/** Reads the Super Admin's "AI actions per month" box: blank = use the plan's allowance. */
export function parseAiLimitOverride(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = raw.trim().replace(/,/g, "");
  if (t === "") return { ok: true, value: null };
  if (!/^\d{1,7}$/.test(t)) return { ok: false, error: "Enter a whole number of AI actions (0 or more), or leave it blank to use the plan's allowance." };
  return { ok: true, value: parseInt(t, 10) };
}

export function monthStartIso(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}
export function nextMonthStartIso(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

export interface AiUsageSummary {
  /** AI actions used from the plan's monthly allowance (actions paid for from top-up credit are not counted here). */
  used: number;
  /** Top-up AI actions still available (bought, never expire); used only after the monthly allowance is spent. */
  topup: number;
  limit: number;
  remaining: number;
  /** What can still be spent right now: the plan's remaining actions plus top-up credit. */
  available: number;
  planName: string;
  resetsAt: string;
  inputTokens: number;
  outputTokens: number;
}

export async function getAiUsage(academyId: string): Promise<AiUsageSummary> {
  const academy = await Academies.byId(academyId);
  const plan = academy ? await Plans.byId(academy.plan_id) : undefined;
  const limit = aiLimitForAcademy(academy, plan);
  const row = await queryOne<{ used: string; input_tokens: string | null; output_tokens: string | null }>(
    `SELECT count(*) AS used, COALESCE(sum(input_tokens), 0) AS input_tokens, COALESCE(sum(output_tokens), 0) AS output_tokens
     FROM ai_usage WHERE academy_id = $1 AND created_at >= $2 AND source <> 'help' AND topup = 0`,
    [academyId, monthStartIso()]
  );
  const used = Number(row?.used ?? 0);
  const topup = await topupBalance(academyId, "ai");
  return {
    used,
    topup,
    limit,
    remaining: Math.max(0, limit - used),
    available: Math.max(0, limit - used) + topup,
    planName: plan?.name ?? "your plan",
    resetsAt: nextMonthStartIso(),
    inputTokens: Number(row?.input_tokens ?? 0),
    outputTokens: Number(row?.output_tokens ?? 0),
  };
}

export interface AiUsageRow {
  id: string;
  user_id: string | null;
  user_name: string | null;
  source: string;
  label: string | null;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
}

export async function recentAiUsage(academyId: string, limit = 15): Promise<AiUsageRow[]> {
  return queryAll<AiUsageRow>(
    `SELECT u.id, u.user_id, usr.name AS user_name, u.source, u.label, u.input_tokens, u.output_tokens, u.created_at
     FROM ai_usage u LEFT JOIN users usr ON usr.id = u.user_id
     WHERE u.academy_id = $1 ORDER BY u.created_at DESC LIMIT $2`,
    [academyId, limit]
  );
}

/** Usage for every academy this month — for the super-admin overview. */
export async function aiUsageByAcademy(): Promise<{ academy_id: string; used: number }[]> {
  const rows = await queryAll<{ academy_id: string; used: string }>(
    "SELECT academy_id, count(*) AS used FROM ai_usage WHERE created_at >= $1 AND source <> 'help' AND topup = 0 GROUP BY academy_id",
    [monthStartIso()]
  );
  return rows.map((r) => ({ academy_id: r.academy_id, used: Number(r.used) }));
}

/**
 * Reserves one AI action for the academy in the current context, or throws
 * AiLimitError when its monthly cap is already reached. Returns the usage
 * row id, or null when there is no academy context (the public signup
 * preview, which has its own per-visitor limit below).
 */
export async function reserveAiAction(): Promise<string | null> {
  const ctx = storage.getStore();
  if (!ctx) return null;
  if (ctx.source === "help") return reserveHelpAction(ctx);
  const academy = await Academies.byId(ctx.academyId);
  const plan = academy ? await Plans.byId(academy.plan_id) : undefined;
  const limit = aiLimitForAcademy(academy, plan);
  const id = newId();
  // One statement: insert the row only while the month's count is below the
  // cap, so two simultaneous requests can't both take the last action.
  const row = await queryOne<{ id: string }>(
    `INSERT INTO ai_usage (id, academy_id, user_id, source, label, created_at)
     SELECT $1, $2, $3, $4, $5, $6
     WHERE (SELECT count(*) FROM ai_usage WHERE academy_id = $2 AND created_at >= $7 AND source <> 'help' AND topup = 0) < $8
     RETURNING id`,
    [id, ctx.academyId, ctx.userId ?? null, ctx.source, ctx.label ?? null, nowIso(), monthStartIso(), limit]
  );
  if (!row) {
    // The plan's allowance is spent: pay for this action from top-up credit, if the academy has bought any.
    if ((await takeTopup(ctx.academyId, "ai", 1)) === 1) {
      await exec("INSERT INTO ai_usage (id, academy_id, user_id, source, label, created_at, topup) VALUES ($1,$2,$3,$4,$5,$6,1)", [id, ctx.academyId, ctx.userId ?? null, ctx.source, ctx.label ?? null, nowIso()]);
      return id;
    }
    const { used } = await getAiUsage(ctx.academyId);
    throw new AiLimitError(used, limit);
  }
  return row.id;
}

// Help-agent questions are recorded (so the cost is visible) but do NOT use the plan's monthly AI
// allowance - an admin who has used up their generation allowance can still ask how to do something.
// They have their own, separate daily limit instead.
export const HELP_DAILY_LIMIT = 40;

export class HelpLimitError extends Error {
  constructor() {
    super(`The help assistant has answered ${HELP_DAILY_LIMIT} questions for this academy in the last 24 hours.`);
    this.name = "HelpLimitError";
  }
}

export function isHelpLimitError(err: unknown): err is HelpLimitError {
  return err instanceof HelpLimitError || (err as { name?: string } | null)?.name === "HelpLimitError";
}

async function reserveHelpAction(ctx: AiMeterContext): Promise<string | null> {
  const id = newId();
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const row = await queryOne<{ id: string }>(
    `INSERT INTO ai_usage (id, academy_id, user_id, source, label, created_at)
     SELECT $1, $2, $3, 'help', $4, $5
     WHERE (SELECT count(*) FROM ai_usage WHERE academy_id = $2 AND source = 'help' AND created_at >= $6) < $7
     RETURNING id`,
    [id, ctx.academyId, ctx.userId ?? null, ctx.label ?? "Help question", nowIso(), since, HELP_DAILY_LIMIT]
  );
  if (!row) throw new HelpLimitError();
  return row.id;
}

export async function recordAiTokens(usageId: string, usage: { input_tokens?: number; output_tokens?: number } | undefined): Promise<void> {
  if (!usageId || !usage) return;
  await exec("UPDATE ai_usage SET input_tokens = $1, output_tokens = $2 WHERE id = $3", [
    Math.max(0, Math.trunc(usage.input_tokens ?? 0)),
    Math.max(0, Math.trunc(usage.output_tokens ?? 0)),
    usageId,
  ]).catch((err) => console.error("[ai-usage] couldn't record token counts:", err));
}

/**
 * Wraps one Anthropic API call so it is counted and capped. Everything that
 * talks to Anthropic goes through this — never call messages.create directly.
 */
export async function meteredCall<T extends { usage?: { input_tokens?: number; output_tokens?: number } }>(fn: () => Promise<T>): Promise<T> {
  const ctx = storage.getStore();
  if (ctx?.group) {
    // Inside meteredGroup(): the action was reserved up front, so just add up the tokens.
    const result = await fn();
    ctx.group.input += Math.max(0, Math.trunc(result.usage?.input_tokens ?? 0));
    ctx.group.output += Math.max(0, Math.trunc(result.usage?.output_tokens ?? 0));
    return result;
  }
  const usageId = await reserveAiAction();
  const result = await fn();
  if (usageId) await recordAiTokens(usageId, result.usage);
  return result;
}

/**
 * Runs several small Anthropic calls that together make ONE piece of content (for example a slide deck written as an outline plus
 * a few batches of slides, in parallel) as a single AI action: one action is reserved up front (refused at the cap, before any
 * call is made) and the token counts of every call inside are added to that one usage row. The calls are made small on purpose,
 * so each finishes quickly; counting them separately would make a deck cost four actions instead of one.
 */
export async function meteredGroup<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = storage.getStore();
  if (!ctx || ctx.group) return fn(); // no academy context (tests, public preview) or already inside a group
  const usageId = await reserveAiAction();
  const group = { usageId, input: 0, output: 0 };
  try {
    return await storage.run({ ...ctx, group }, fn);
  } finally {
    if (usageId && (group.input || group.output)) await recordAiTokens(usageId, { input_tokens: group.input, output_tokens: group.output });
  }
}

/** Friendly sentence for when the cap stops a request. */
export function aiLimitMessage(err: AiLimitError, resetsAt = nextMonthStartIso()): string {
  const when = new Date(resetsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return `Your academy has used all ${err.limit} AI actions included in its plan this month and has no top-up credit left. The allowance resets on ${when} — or an academy admin can buy a top-up pack (Billing → Top up) to carry on now.`;
}

// ---------- Public signup preview (no academy yet) ----------
const PUBLIC_PER_VISITOR_PER_HOUR = 6;
const PUBLIC_PER_DAY_TOTAL = 400;

export function hashVisitor(ip: string): string {
  const salt = process.env.SESSION_SECRET || process.env.AUTH_SECRET || "skillsacademy";
  return createHash("sha256").update(`${salt}|${ip}`).digest("hex").slice(0, 32);
}

/**
 * Records and checks one public AI call (no academy is involved); false = over the limit. Each kind of public feature has its own
 * per-visitor hourly limit and its own daily total, so a busy website assistant can never use up the signup preview's allowance.
 */
export async function allowPublicAiCall(ip: string, opts: { kind?: "signup" | "sales"; perHour?: number; perDay?: number } = {}): Promise<boolean> {
  const kind = opts.kind ?? "signup";
  const perHour = opts.perHour ?? PUBLIC_PER_VISITOR_PER_HOUR;
  const perDay = opts.perDay ?? PUBLIC_PER_DAY_TOTAL;
  const visitor = hashVisitor(ip || "unknown");
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const row = await queryOne<{ id: string }>(
    `INSERT INTO ai_public_usage (id, visitor_hash, created_at, kind)
     SELECT $1, $2, $3, $8
     WHERE (SELECT count(*) FROM ai_public_usage WHERE visitor_hash = $2 AND kind = $8 AND created_at >= $4) < $5
       AND (SELECT count(*) FROM ai_public_usage WHERE kind = $8 AND created_at >= $6) < $7
     RETURNING id`,
    [newId(), visitor, nowIso(), hourAgo, perHour, dayAgo, perDay, kind]
  );
  if (row) {
    // Keep the table small: nothing older than two days is ever consulted.
    await exec("DELETE FROM ai_public_usage WHERE created_at < $1", [new Date(Date.now() - 2 * 86_400_000).toISOString()]).catch(() => {});
  }
  return !!row;
}
