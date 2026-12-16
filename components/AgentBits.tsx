import type { AgentHealth } from "@/lib/agents";
import { formatDateTime } from "@/lib/utils";

export const THEME = { ["--brand-primary" as never]: "#0B1F3B", ["--brand-secondary" as never]: "#12294d", ["--brand-accent" as never]: "#FBCB07" };

const HEALTH_STYLE: Record<AgentHealth, string> = {
  on_schedule: "bg-emerald-50 text-emerald-700",
  not_started: "bg-gray-100 text-gray-600",
  waiting: "bg-amber-50 text-amber-700",
  attention: "bg-amber-50 text-amber-700",
  overdue: "bg-red-50 text-red-700",
  failed: "bg-red-50 text-red-700",
};

export function HealthPill({ health, children }: { health: AgentHealth; children: React.ReactNode }) {
  return <span className={`text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 ${HEALTH_STYLE[health]}`}>{children}</span>;
}

export function Pill({ tone, children }: { tone: "green" | "amber" | "red" | "grey" | "blue"; children: React.ReactNode }) {
  const cls = { green: "bg-emerald-50 text-emerald-700", amber: "bg-amber-50 text-amber-700", red: "bg-red-50 text-red-700", grey: "bg-gray-100 text-gray-600", blue: "bg-blue-50 text-blue-700" }[tone];
  return <span className={`text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 ${cls}`}>{children}</span>;
}

export function Stat({ label, value, sub, testId }: { label: string; value: string | number; sub?: string; testId?: string }) {
  return (
    <div className="app-card p-5" data-testid={testId}>
      <div className="text-2xl font-bold text-gray-900">{value}</div>
      <div className="text-xs text-gray-500 mt-1">{label}</div>
      {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
    </div>
  );
}

export function ago(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "never";
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 48) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} days ago`;
}

export function When({ iso }: { iso: string | null }) {
  return iso ? <span title={formatDateTime(iso)}>{ago(iso)}</span> : <span>never</span>;
}

/** Report links come from agents, so only absolute web links are shown as links. */
export function ExtLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href || !/^https?:\/\//i.test(href)) return null;
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline text-blue-700 break-all">{children}</a>;
}
