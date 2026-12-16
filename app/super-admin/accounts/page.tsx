import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { Accounts, DEFAULT_ACADEMY_LIMIT } from "@/lib/accounts";
import { PlatformSettings, Plans } from "@/lib/queries";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { statusOf } from "@/lib/accountStatus";
import { deleteAccount, setAccountActive, setAccountLimit, setDefaultAcademyLimit } from "@/lib/actions/accountAdmin";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function SuperAdminAccountsPage({ searchParams }: { searchParams: Promise<{ q?: string; error?: string; deleted?: string; n?: string; account?: string; academy?: string }> }) {
  const session = await requireSuperAdminSession();
  const { q = "", error, deleted, n, account: errAccount, academy: errAcademy } = await searchParams;
  const needle = q.trim().toLowerCase();
  const all = await Accounts.listWithCounts();
  const accounts = needle ? all.filter((a) => [a.account_number, a.name, a.owner_email, a.owner_name].some((v) => v.toLowerCase().includes(needle))) : all;
  const [allAcademies, plans] = await Promise.all([Accounts.allAcademies(), Plans.all()]);
  const planName = new Map(plans.map((p) => [p.id, p.name]));
  const byAccount = new Map<string, typeof allAcademies>();
  for (const ac of allAcademies) byAccount.set(ac.account_id!, [...(byAccount.get(ac.account_id!) ?? []), ac]);
  const TONE = { ok: "text-emerald-700", warn: "text-amber-700", bad: "text-red-700" } as const;
  const defaultLimit = await PlatformSettings.get("max_academies_per_account", String(DEFAULT_ACADEMY_LIMIT));

  return (
    <PortalShell
      brandName="SkillsAcademy.ai"
      brandTag="Platform Admin"
      themeStyle={{ ["--brand-primary" as never]: "#0B1F3B", ["--brand-secondary" as never]: "#12294d", ["--brand-accent" as never]: "#FBCB07" }}
      navItems={SUPER_ADMIN_NAV()}
      activeHref={saHref("/super-admin/accounts")}
      userName={session.name}
      userRoleLabel="Super Admin"
      logoutRedirect={saHref("/super-admin/login")}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Accounts</h1>
      <p className="text-gray-500 text-sm mb-6">
        Each business, charity or public body has one account (with an account number) and can run several academies. Every academy is still billed on its own plan.
      </p>

      {deleted && (
        <p role="status" className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" data-testid="account-deleted">
          Account {deleted} and its {n ?? "0"} {n === "1" ? "academy were" : "academies were"} permanently deleted.
        </p>
      )}
      {error === "confirm" && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" data-testid="account-delete-error">Nothing was deleted: type the account number {errAccount} exactly to confirm.</p>}
      {error === "billing_not_stopped" && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" data-testid="account-delete-error">Nothing more was deleted: the Stripe subscription for academy {errAcademy} (account {errAccount}) could not be cancelled. Cancel it in the Stripe Dashboard, or check the System check page, then try again.</p>}
      {error === "delete_failed" && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" data-testid="account-delete-error">Deleting account {errAccount} failed part-way, so some of its academies may already be erased. Try again; the System check page has the reason.</p>}
      {error === "not_found" && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">That account no longer exists.</p>}

      <div className="app-card p-5 mb-6 flex flex-wrap items-end gap-6">
        <form className="flex items-end gap-2" action="">
          <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
            Search
            <input name="q" defaultValue={q} placeholder="Account number, name or email" className="rounded-md border border-gray-300 px-3 py-2 text-sm font-normal w-72" data-testid="accounts-search" />
          </label>
          <button type="submit" className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold">Find</button>
        </form>
        <form action={setDefaultAcademyLimit} className="flex items-end gap-2">
          <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
            Academies allowed per account (default)
            <input name="limit" type="number" min={1} max={200} defaultValue={defaultLimit} className="rounded-md border border-gray-300 px-3 py-2 text-sm font-normal w-28" data-testid="default-limit" />
          </label>
          <button type="submit" className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold">Save</button>
        </form>
      </div>

      <div className="grid gap-3" data-testid="accounts-list">
        {accounts.map((a) => (
          <div key={a.id} className="app-card p-5" data-testid="account-row">
            <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-semibold text-gray-900">
                <span className="font-mono text-sm text-gray-500 mr-2" data-testid="account-row-number">{a.account_number}</span>
                {a.name}
                {!a.is_active && <span className="ml-2 text-xs font-semibold text-red-600">Switched off</span>}
              </div>
              <div className="text-xs text-gray-500 mt-1">
                <span className="capitalize">{a.sector.replace("_", " ")}</span> · {a.owner_name} · {a.owner_email} · since {formatDate(a.created_at)} · <strong>{a.academies}</strong> {a.academies === 1 ? "academy" : "academies"}
              </div>
            </div>
            <div className="flex items-end gap-4 flex-wrap">
              <form action={setAccountLimit.bind(null, a.id)} className="flex items-end gap-2">
                <label className="text-xs font-semibold text-gray-600 grid gap-1">
                  Limit
                  <input name="limit" type="number" min={1} max={200} defaultValue={a.academy_limit ?? ""} placeholder={`default (${defaultLimit})`} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm font-normal w-36" />
                </label>
                <button type="submit" className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold">Set</button>
              </form>
              <form action={setAccountActive.bind(null, a.id)}>
                <input type="hidden" name="active" value={a.is_active ? "0" : "1"} />
                <button type="submit" className={`rounded-md px-3 py-1.5 text-sm font-semibold border ${a.is_active ? "border-red-200 text-red-700" : "border-emerald-200 text-emerald-700"}`}>
                  {a.is_active ? "Switch off sign-in" : "Switch on sign-in"}
                </button>
              </form>
            </div>
            </div>
            <div className="mt-4 border-t border-gray-100 pt-3" data-testid="account-academies">
              <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Academies under this account</div>
              {(byAccount.get(a.id) ?? []).length === 0 && <p className="text-sm text-gray-500">No academies yet.</p>}
              <ul className="grid gap-2">
                {(byAccount.get(a.id) ?? []).map((ac) => {
                  const st = statusOf(ac);
                  return (
                    <li key={ac.id} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="account-academy-row">
                      <span>
                        <span className="font-medium text-gray-900">{ac.name}</span>
                        <span className="text-gray-500"> · /a/{ac.slug} · {planName.get(ac.plan_id) ?? "No plan"} plan{ac.billed_from_start === 1 ? " · billed from the start" : ""}</span>
                        {ac.is_deleted === 1 && <span className="ml-2 text-xs font-semibold text-red-600">Deleted (can be restored under Academies)</span>}
                      </span>
                      <span className={`text-xs font-semibold ${TONE[st.tone]}`}>{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <form action={deleteAccount.bind(null, a.id)} className="mt-4 border-t border-gray-100 pt-3 flex flex-wrap items-end gap-3" data-testid="account-delete-form">
              <label className="text-xs font-semibold text-gray-600 grid gap-1">
                Delete this account and all its academies for good: type {a.account_number} to confirm
                <input name="confirm" autoComplete="off" placeholder={a.account_number} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm font-normal w-44" data-testid="account-delete-confirm" />
              </label>
              <ConfirmSubmitButton
                confirmMessage={`Permanently delete account ${a.account_number} (${a.name}) and its ${(byAccount.get(a.id) ?? []).length} academies? Their Stripe subscriptions are ended and every course, module, learner and record is erased. This cannot be undone.`}
                className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50"
              >
                Delete account and academies
              </ConfirmSubmitButton>
            </form>
          </div>
        ))}
        {accounts.length === 0 && <p className="text-sm text-gray-500">No accounts match.</p>}
      </div>
    </PortalShell>
  );
}
