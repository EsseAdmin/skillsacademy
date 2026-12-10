import Link from "next/link";
import { TopupPacks, TOPUP_LABEL, money, perUnit, type TopupKind } from "@/lib/topups";

/**
 * Shown under a usage meter when nothing is left to spend (monthly allowance and any top-up credit): says so, shows the cheapest and
 * the best-value pack, and sends an academy admin to Billing -> Top up. Instructors are told to ask an admin. Renders nothing while
 * credit remains.
 */
export default async function TopupPrompt({ slug, area, kind, remaining }: { slug: string; area: "admin" | "instructor"; kind: TopupKind; remaining: number }) {
  if (remaining > 0) return null;
  const packs = await TopupPacks.list(kind, true);
  const label = TOPUP_LABEL[kind];
  return (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid={`topup-prompt-${kind}`}>
      <div className="font-semibold mb-1">You&apos;ve used all your {label.many}</div>
      <p className="text-xs mb-2">
        Carry on straight away with a top-up pack. It is used after your monthly allowance, never expires, and is paid by card through Stripe.
        {packs.length > 0 && <> Packs start at <strong>{money(packs[0].price_pence)}</strong> for {packs[0].quantity} {label.many}{packs.length > 1 ? `; the largest is ${perUnit(packs[packs.length - 1])}` : ""}.</>}
      </p>
      {area === "admin" ? (
        <Link href={`/a/${slug}/admin/billing#topup`} className="app-btn-primary rounded-md px-4 py-2 text-xs font-semibold inline-block" data-testid={`topup-link-${kind}`}>Top up {label.many}</Link>
      ) : (
        <p className="text-xs">Ask an academy admin to buy a top-up pack from Billing.</p>
      )}
    </div>
  );
}
