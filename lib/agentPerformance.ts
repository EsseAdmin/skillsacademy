// Sales and marketing performance for the Super Admin. The sales numbers that matter (trials, paying academies) come straight from
// the platform's own database, so a win is a real payment and never an agent's say-so. The agents add what the platform can't
// see: outreach, replies, demos, LinkedIn results.
import { queryAll } from "@/lib/db";
import { SALES_FLOOR_PER_MONTH, SALES_STRETCH_PER_MONTH, type AgentReportRow, metricsOf, SALES_METRICS, MARKETING_METRICS } from "@/lib/agents";

export type Pace = "met" | "on_pace" | "behind";

export function monthPace(wins: number, now: Date = new Date()): { floor: number; stretch: number; expectedFloor: number; pace: Pace; dayOfMonth: number; daysInMonth: number } {
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const dayOfMonth = now.getUTCDate();
  const expectedFloor = (SALES_FLOOR_PER_MONTH * dayOfMonth) / daysInMonth;
  const pace: Pace = wins >= SALES_FLOOR_PER_MONTH ? "met" : wins >= Math.floor(expectedFloor) ? "on_pace" : "behind";
  return { floor: SALES_FLOOR_PER_MONTH, stretch: SALES_STRETCH_PER_MONTH, expectedFloor, pace, dayOfMonth, daysInMonth };
}

export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

/** The last `n` calendar months (UTC), oldest first, as YYYY-MM. */
export function lastMonths(n: number, now: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  return out;
}

export interface PlatformSales {
  months: { month: string; signups: number; wins: number }[];
  winsThisMonth: number;
  signupsThisMonth: number;
  trialing: number;
  trialsEndingSoon: number;
  paying: number;
  cancelling: number;
  sectors: { sector: string; academies: number; paying: number }[];
}

export async function platformSales(now: Date = new Date()): Promise<PlatformSales> {
  const months = lastMonths(6, now);
  const since = `${months[0]}-01T00:00:00.000Z`;
  const [signups, wins, current, sectors] = await Promise.all([
    queryAll<{ m: string; n: number }>("SELECT substr(created_at,1,7) AS m, count(*)::int AS n FROM academies WHERE is_complimentary = 0 AND created_at >= $1 GROUP BY 1", [since]),
    queryAll<{ m: string; n: number }>(
      `SELECT substr(f.first_paid,1,7) AS m, count(*)::int AS n
         FROM (SELECT academy_id, MIN(created_at) AS first_paid FROM subscription_invoices WHERE status = 'paid' AND amount_pence > 0 GROUP BY academy_id) f
         JOIN academies a ON a.id = f.academy_id
        WHERE a.is_complimentary = 0 AND f.first_paid >= $1 GROUP BY 1`,
      [since]
    ),
    queryAll<{ trialing: number; soon: number; paying: number; cancelling: number }>(
      `SELECT count(*) FILTER (WHERE subscription_status = 'trialing' AND is_complimentary = 0)::int AS trialing,
              count(*) FILTER (WHERE subscription_status = 'trialing' AND is_complimentary = 0 AND trial_ends_at >= $1 AND trial_ends_at < $2)::int AS soon,
              count(*) FILTER (WHERE subscription_status = 'active' AND is_complimentary = 0)::int AS paying,
              count(*) FILTER (WHERE cancellation_requested_at IS NOT NULL)::int AS cancelling
         FROM academies WHERE is_deleted = 0`,
      [now.toISOString(), new Date(now.getTime() + 7 * 86_400_000).toISOString()]
    ),
    queryAll<{ sector: string; academies: number; paying: number }>(
      `SELECT sector, count(*)::int AS academies, count(*) FILTER (WHERE subscription_status = 'active')::int AS paying
         FROM academies WHERE is_deleted = 0 AND is_complimentary = 0 GROUP BY sector ORDER BY count(*) DESC`
    ),
  ]);
  const by = (rows: { m: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.m, r.n]));
  const s = by(signups);
  const w = by(wins);
  const thisMonth = months[months.length - 1];
  const c = current[0] ?? { trialing: 0, soon: 0, paying: 0, cancelling: 0 };
  return {
    months: months.map((m) => ({ month: m, signups: s[m] ?? 0, wins: w[m] ?? 0 })),
    winsThisMonth: w[thisMonth] ?? 0,
    signupsThisMonth: s[thisMonth] ?? 0,
    trialing: c.trialing,
    trialsEndingSoon: c.soon,
    paying: c.paying,
    cancelling: c.cancelling,
    sectors,
  };
}

/** Adds up the agents' reported numbers for a set of reports (for example every report this month). */
export function sumMetrics(reports: AgentReportRow[], keys: readonly string[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const r of reports) {
    const m = metricsOf(r);
    for (const k of keys) out[k] += m[k] ?? 0;
  }
  return out;
}

export const SALES_KEYS = SALES_METRICS;
export const MARKETING_KEYS = MARKETING_METRICS;
