// The billing status shown for an academy on the account dashboard and in Super Admin -> Accounts.
import type { Academy } from "@/lib/queries";
import { complimentaryState } from "@/lib/complimentary";
import { daysRemaining, isTrialActive } from "@/lib/utils";

export function statusOf(a: Academy): { label: string; tone: "ok" | "warn" | "bad" } {
  if (a.cancellation_requested_at) return { label: "Cancellation requested", tone: "bad" };
  if (complimentaryState(a).active) return { label: "Complimentary", tone: "ok" };
  if (a.subscription_status === "active") return { label: "Active", tone: "ok" };
  if (a.subscription_status === "past_due") return { label: "Payment overdue", tone: "bad" };
  if (a.subscription_status === "canceled") return { label: "Cancelled", tone: "bad" };
  if (a.billed_from_start === 1) return { label: "Payment needed", tone: "warn" };
  if (a.stripe_subscription_id) return { label: isTrialActive(a.trial_ends_at) ? `Trial, card saved (${daysRemaining(a.trial_ends_at)}d left)` : "Trial ended", tone: "ok" };
  return isTrialActive(a.trial_ends_at) ? { label: `Free trial (${daysRemaining(a.trial_ends_at)}d left)`, tone: "warn" } : { label: "Trial ended: subscribe", tone: "bad" };
}

export const TONE = { ok: "#7ee0a1", warn: "#fbcb07", bad: "#ff8a8a" } as const;
