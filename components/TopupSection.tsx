import { Academies, Plans } from "@/lib/queries";
import { getAiUsage } from "@/lib/aiUsage";
import { avatarAllowance } from "@/lib/avatarStore";
import { formatMinutes } from "@/lib/avatarRules";
import { planHasAvatars } from "@/lib/planFeatures";
import { TopupPacks, recentTopups, TOPUP_LABEL, money, perUnit, type TopupKind, type TopupPack } from "@/lib/topups";
import { buyTopup } from "@/lib/actions/topups";
import { formatDate } from "@/lib/utils";
import TopupBuyButton from "@/components/TopupBuyButton";

/** Billing -> "Top up AI actions and avatar minutes": balances, the price list, and a Buy button per pack (Stripe Checkout). */
export default async function TopupSection({ slug, academyId, paid, canceled }: { slug: string; academyId: string; paid?: boolean; canceled?: boolean }) {
  const academy = (await Academies.byId(academyId))!;
  const plan = await Plans.byId(academy.plan_id);
  const hasAvatars = planHasAvatars(plan?.key);
  const [ai, avatar, packs, history] = await Promise.all([getAiUsage(academyId), hasAvatars ? avatarAllowance(academyId) : null, TopupPacks.list(undefined, true), recentTopups(academyId, 8)]);
  const kinds: TopupKind[] = hasAvatars ? ["ai", "avatar"] : ["ai"];
  const byKind = (k: TopupKind) => packs.filter((p) => p.kind === k);
  const best = (list: TopupPack[]) => (list.length > 1 ? [...list].sort((a, b) => a.price_pence / a.quantity - b.price_pence / b.quantity)[0].id : "");

  return (
    <div className="app-card p-6 mb-8" id="topup" data-testid="topup-section">
      <h2 className="font-semibold text-gray-900 mb-1">Top up AI actions and avatar minutes</h2>
      <p className="text-xs text-gray-500 mb-4">
        Your plan includes a monthly allowance. When it is used up, buy a top-up pack to carry on straight away. Top-up credit is used only after your monthly allowance, <strong>never expires</strong>, and is paid once by card through Stripe (not a subscription).
      </p>
      {paid && <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm" data-testid="topup-paid">✅ Thank you. Your payment is being confirmed, and the credit appears here within a minute or so (refresh if it hasn&apos;t yet).</div>}
      {canceled && <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 text-sm">Checkout was canceled — no payment was taken.</div>}

      <div className="grid sm:grid-cols-2 gap-3 mb-5 text-sm">
        <div className="rounded-lg border border-gray-200 p-3" data-testid="balance-ai">
          <div className="text-xs text-gray-500 mb-0.5">AI actions</div>
          <div className="text-gray-900"><strong>{ai.remaining}</strong> of {ai.limit} left this month</div>
          <div className="text-gray-700">Top-up credit: <strong data-testid="balance-ai-topup">{ai.topup}</strong></div>
        </div>
        {hasAvatars && avatar ? (
          <div className="rounded-lg border border-gray-200 p-3" data-testid="balance-avatar">
            <div className="text-xs text-gray-500 mb-0.5">Avatar minutes</div>
            <div className="text-gray-900"><strong>{formatMinutes(Math.max(0, avatar.limitMinutes * 60 - avatar.usedSeconds))}</strong> of {avatar.limitMinutes} min left this month</div>
            <div className="text-gray-700">Top-up credit: <strong data-testid="balance-avatar-topup">{formatMinutes(avatar.topupSeconds)}</strong></div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-gray-300 p-3 text-xs text-gray-500">Avatars are included in the Growth and Enterprise plans. Upgrade your plan above to use them.</div>
        )}
      </div>

      {kinds.map((k) => {
        const list = byKind(k);
        const star = best(list);
        return (
          <div key={k} className="mb-5">
            <h3 className="text-sm font-semibold text-gray-900 mb-2">{k === "ai" ? "AI actions" : "Avatar minutes"}</h3>
            {list.length === 0 ? (
              <p className="text-xs text-gray-500">No packs are on sale right now.</p>
            ) : (
              <div className="grid sm:grid-cols-3 gap-3">
                {list.map((p) => (
                  <div key={p.id} className={`rounded-lg border p-4 ${p.id === star ? "border-emerald-400 bg-emerald-50/40" : "border-gray-200"}`} data-testid={`pack-${k}`}>
                    <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{p.name}{p.id === star ? " · best value" : ""}</div>
                    <div className="text-lg font-bold text-gray-900 mt-1">{p.quantity.toLocaleString("en-GB")} {TOPUP_LABEL[k].many}</div>
                    <div className="text-xl font-bold text-gray-900">{money(p.price_pence)}</div>
                    <div className="text-xs text-gray-500 mb-3">{perUnit(p)}</div>
                    <TopupBuyButton action={buyTopup.bind(null, slug, p.id)} label={`Buy for ${money(p.price_pence)}`} testId={`buy-${k}`} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {history.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-gray-900 mb-2">Your top-ups</h3>
          <div className="space-y-1 text-sm" data-testid="topup-history">
            {history.map((h) => (
              <div key={h.id} className="flex justify-between gap-3 border-b border-gray-100 pb-1 last:border-0">
                <span>{formatDate(h.created_at)} · {h.quantity.toLocaleString("en-GB")} {TOPUP_LABEL[h.kind].many}{h.source === "grant" ? " (added by the platform team)" : ""}</span>
                <span className="text-gray-500">{h.source === "grant" ? "" : money(h.price_pence)} · {h.kind === "avatar" ? formatMinutes(h.remaining) : h.remaining} left</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
