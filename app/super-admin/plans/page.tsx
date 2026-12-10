import { requireSuperAdminSession } from "@/lib/authz";
import { Plans } from "@/lib/queries";
import { aiLimitForPlan } from "@/lib/aiUsage";
import { avatarMinutesForPlan } from "@/lib/avatarRules";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { updatePlan, deletePlan, setTrialDaysForAllPlans } from "@/lib/actions/superadmin";
import { summariseTrials, MAX_TRIAL_DAYS } from "@/lib/trial";
import CreatePlanForm from "@/components/CreatePlanForm";
import SyncStripeButton from "@/components/SyncStripeButton";
import { saHref } from "@/lib/superAdminPath";
import { TopupPacks, TOPUP_LABEL, perUnit } from "@/lib/topups";
import { saveTopupPack, createTopupPack } from "@/lib/actions/topupAdmin";

export default async function SuperAdminPlansPage({ searchParams }: { searchParams: Promise<{ error?: string; trial_saved?: string; topupError?: string; topupSaved?: string }> }) {
  const session = await requireSuperAdminSession();
  const { error, trial_saved, topupError, topupSaved } = await searchParams;
  const packs = await TopupPacks.list();
  const plans = await Plans.all();
  const activePlans = plans.filter((p) => p.is_active);
  const trialNow = summariseTrials(activePlans);

  return (
    <PortalShell
      brandName="SkillsAcademy.ai"
      brandTag="Platform Admin"
      themeStyle={{ ["--brand-primary" as never]: "#0B1F3B", ["--brand-secondary" as never]: "#12294d", ["--brand-accent" as never]: "#FBCB07" }}
      navItems={SUPER_ADMIN_NAV()}
      activeHref={saHref("/super-admin/plans")}
      userName={session.name}
      userRoleLabel="Super Admin"
      logoutRedirect={saHref("/super-admin/login")}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Subscription Plans</h1>
      <p className="text-gray-500 text-sm mb-8">Edit pricing, limits and features for every plan on the platform.</p>

      {error === "trial_days" && (
        <div className="mb-6 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The free trial wasn&apos;t saved: enter a whole number of days from 0 to {MAX_TRIAL_DAYS} (0 means no free trial).
        </div>
      )}
      {trial_saved !== undefined && /^\d+$/.test(trial_saved) && (
        <div className="mb-6 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          ✅ Free trial set to {trial_saved} day{trial_saved === "1" ? "" : "s"} on every plan. The homepage, pricing cards and
          sign-up page now show it.
        </div>
      )}
      {error === "min_price" && (
        <div className="mb-6 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          That price wasn&apos;t saved: Stripe can&apos;t charge less than £0.30, so a plan priced between £0.01 and £0.29 would fail at checkout.
          Use £0.00 for a free plan, or at least £0.30.
        </div>
      )}
      {plans.some((p) => p.price_pence > 0 && p.price_pence < 30) && (
        <div className="mb-6 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          <strong>Payments will fail for:</strong>{" "}
          {plans.filter((p) => p.price_pence > 0 && p.price_pence < 30).map((p) => `${p.name} (£${(p.price_pence / 100).toFixed(2)})`).join(", ")}
          . Stripe won&apos;t charge less than £0.30 — raise {plans.filter((p) => p.price_pence > 0 && p.price_pence < 30).length === 1 ? "this price" : "these prices"}{" "}
          and click Sync plans to Stripe.
        </div>
      )}

      <div className="app-card p-6 mb-8">
        <h2 className="font-semibold text-gray-900 mb-1">Free trial length</h2>
        <p className="text-xs text-gray-500 mb-4">
          Set the free trial for every plan at once, or change an individual plan&apos;s &quot;Trial days&quot; below. The homepage,
          pricing cards and sign-up page update automatically. Academies already on a trial keep the end date they were given.
          Currently showing on the homepage:{" "}
          <strong className="text-gray-800" data-testid="homepage-trial-now">
            {trialNow.hasTrial ? trialNow.phrase : "no free trial"}
          </strong>
          .
        </p>
        <form action={setTrialDaysForAllPlans} className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
            Trial days (all plans)
            <input
              name="trial_days"
              type="number"
              min={0}
              max={MAX_TRIAL_DAYS}
              step={1}
              required
              defaultValue={trialNow.uniform ? trialNow.min : 14}
              data-testid="trial-days-all"
              className="rounded-md border border-gray-300 px-3 py-2 text-sm w-32"
            />
          </label>
          <button type="submit" className="app-btn-primary rounded-md px-4 py-2 text-sm font-semibold">
            Apply to all plans
          </button>
        </form>
      </div>

      <div className="app-card p-6 mb-8">
        <h2 className="font-semibold text-gray-900 mb-1">Stripe billing</h2>
        <p className="text-xs text-gray-500 mb-4">
          Provisions a real Stripe Product + Price for every active plan below, so academies can actually pay for them. Safe to
          re-run after changing a price — see the <a href={saHref("/super-admin/payouts")} className="app-link">Payouts</a> page for
          getting that money into your bank account.
        </p>
        <SyncStripeButton />
      </div>

      <div className="space-y-6 mb-10">
        {plans.map((p) => {
          const features: string[] = JSON.parse(p.features_json);
          return (
            <form key={p.id} action={updatePlan} className="app-card p-6">
              <input type="hidden" name="planId" value={p.id} />
              <div className="mb-4">
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 ${
                    p.stripe_price_id ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500"
                  }`}
                >
                  {p.stripe_price_id ? "✓ Synced to Stripe" : "Not synced to Stripe yet"}
                </span>
              </div>
              <div className="grid md:grid-cols-4 gap-4 mb-4">
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Name
                  <input name="name" defaultValue={p.name} className="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Price (£/mo)
                  <input name="price" type="number" step="0.01" defaultValue={(p.price_pence / 100).toFixed(2)} className="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Trial days
                  <input name="trial_days" type="number" min={0} max={MAX_TRIAL_DAYS} step={1} defaultValue={p.trial_days} className="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700 mt-5">
                  <input type="checkbox" name="is_active" defaultChecked={!!p.is_active} /> Active (visible on marketing site)
                </label>
              </div>
              <div className="grid md:grid-cols-3 gap-4 mb-4">
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Max learners (blank = unlimited)
                  <input name="max_learners" type="number" defaultValue={p.max_learners ?? ""} className="rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Max instructors
                  <input name="max_instructors" type="number" defaultValue={p.max_instructors ?? ""} className="rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Max courses
                  <input name="max_courses" type="number" defaultValue={p.max_courses ?? ""} className="rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  AI actions per month (blank = default {aiLimitForPlan({ key: p.key, ai_monthly_limit: null })})
                  <input name="ai_monthly_limit" type="number" min={0} defaultValue={p.ai_monthly_limit ?? ""} placeholder={String(aiLimitForPlan(p))} className="rounded-md border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  Avatar video minutes per month (blank = default {avatarMinutesForPlan({ key: p.key, tutor_monthly_minutes: null })})
                  <input name="tutor_monthly_minutes" type="number" min={0} defaultValue={p.tutor_monthly_minutes ?? ""} placeholder={String(avatarMinutesForPlan(p))} className="rounded-md border border-gray-300 px-3 py-2 text-sm" data-testid="plan-tutor-minutes" />
                </label>
              </div>
              <label className="text-xs font-semibold text-gray-600 grid gap-1.5 mb-4">
                Features (one per line)
                <textarea name="features" rows={4} defaultValue={features.join("\n")} className="rounded-md border border-gray-300 px-3 py-2 text-sm" />
              </label>
              <div className="flex gap-3">
                <button type="submit" className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold">
                  Save Plan
                </button>
              </div>
            </form>
          );
        })}
      </div>

      <div className="app-card p-6 mb-8" id="topup-packs" data-testid="topup-packs-admin">
        <h2 className="font-semibold text-gray-900 mb-1">Top-up packs</h2>
        <p className="text-xs text-gray-500 mb-4">What an academy can buy (once, by card through Stripe, in GBP) after it has used its plan&apos;s monthly AI actions or avatar minutes. Credit never expires and is used only after the monthly allowance. Changing a pack never changes credit already bought. Untick &quot;On sale&quot; to hide a pack. Avatar packs are only offered to Growth and Enterprise academies.</p>
        {topupError && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" data-testid="topup-error">{topupError}</div>}
        {topupSaved && <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" data-testid="topup-saved">Saved.</div>}
        {(["ai", "avatar"] as const).map((k) => (
          <div key={k} className="mb-5">
            <h3 className="text-sm font-semibold text-gray-900 mb-2">{k === "ai" ? "AI actions" : "Avatar minutes"}</h3>
            <div className="grid gap-2">
              {packs.filter((x) => x.kind === k).map((x) => (
                <form key={x.id} action={saveTopupPack} className="flex flex-wrap items-end gap-3 border-b border-gray-100 pb-2" data-testid={`pack-form-${k}`}>
                  <input type="hidden" name="packId" value={x.id} />
                  <label className="text-xs text-gray-600 grid gap-1">Name<input name="name" defaultValue={x.name} maxLength={40} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm w-28" /></label>
                  <label className="text-xs text-gray-600 grid gap-1">{k === "ai" ? "Actions" : "Minutes"}<input name="quantity" defaultValue={x.quantity} inputMode="numeric" className="rounded-md border border-gray-300 px-2 py-1.5 text-sm w-24" /></label>
                  <label className="text-xs text-gray-600 grid gap-1">Price (£)<input name="price" defaultValue={(x.price_pence / 100).toFixed(2)} inputMode="decimal" className="rounded-md border border-gray-300 px-2 py-1.5 text-sm w-24" /></label>
                  <label className="text-xs text-gray-600 flex items-center gap-1 pb-2"><input type="checkbox" name="active" defaultChecked={!!x.active} /> On sale</label>
                  <span className="text-xs text-gray-500 pb-2">{perUnit(x)}</span>
                  <button type="submit" className="rounded-md px-3 py-1.5 text-xs font-semibold border border-gray-300 hover:bg-gray-50 mb-0.5">Save</button>
                </form>
              ))}
              <form action={createTopupPack} className="flex flex-wrap items-end gap-3 pt-1">
                <input type="hidden" name="kind" value={k} />
                <label className="text-xs text-gray-600 grid gap-1">New pack<input name="name" placeholder="Name" maxLength={40} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm w-28" /></label>
                <label className="text-xs text-gray-600 grid gap-1">{TOPUP_LABEL[k].unit}<input name="quantity" inputMode="numeric" className="rounded-md border border-gray-300 px-2 py-1.5 text-sm w-24" /></label>
                <label className="text-xs text-gray-600 grid gap-1">Price (£)<input name="price" inputMode="decimal" className="rounded-md border border-gray-300 px-2 py-1.5 text-sm w-24" /></label>
                <button type="submit" className="rounded-md px-3 py-1.5 text-xs font-semibold border border-gray-300 hover:bg-gray-50 mb-0.5">Add pack</button>
              </form>
            </div>
          </div>
        ))}
      </div>

      <div className="app-card p-6 mb-8">
        <h2 className="font-semibold text-gray-900 mb-4">Danger zone</h2>
        <div className="flex flex-wrap gap-3">
          {plans.map((p) => (
            <form key={p.id} action={deletePlan}>
              <input type="hidden" name="planId" value={p.id} />
              <button type="submit" className="text-xs text-red-600 border border-red-200 rounded-md px-3 py-1.5 hover:bg-red-50">
                Delete &quot;{p.name}&quot;
              </button>
            </form>
          ))}
        </div>
      </div>

      <div className="app-card p-6">
        <h2 className="font-semibold text-gray-900 mb-4">Create a new plan</h2>
        <CreatePlanForm />
      </div>
    </PortalShell>
  );
}
