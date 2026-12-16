import Link from "next/link";
import { redirect } from "next/navigation";
import { Plans } from "@/lib/queries";
import { getAccountSession } from "@/lib/accountAuth";
import { Accounts, academyLimitFor } from "@/lib/accounts";
import { accountLogout, openAcademy } from "@/lib/actions/accountPortal";
import { statusOf, TONE } from "@/lib/accountStatus";
import { formatGBP } from "@/lib/utils";

export const dynamic = "force-dynamic";


export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const account = await getAccountSession();
  if (!account) redirect("/account/login");
  const { error } = await searchParams;
  const [academies, plans, limit] = await Promise.all([Accounts.academies(account.id), Plans.all(), academyLimitFor(account)]);
  const planName = new Map(plans.map((p) => [p.id, p]));
  const canAdd = academies.length < limit;

  return (
    <section style={{ paddingTop: 130, minHeight: "100vh" }}>
      <div className="section-tag">Your account</div>
      <h1 className="section-title" data-testid="account-title">{account.name}</h1>
      <p className="section-sub" style={{ marginBottom: 8 }}>
        Account number <strong data-testid="account-number" style={{ color: "#9a6212", letterSpacing: 1 }}>{account.account_number}</strong> · signed in as {account.owner_email}
      </p>
      <p style={{ fontSize: 13.5, color: "rgba(23,32,58,0.7)", marginBottom: 32, maxWidth: 680 }}>
        Each academy below is billed on its own plan. Open one to manage its courses, people and billing; add another whenever your organisation needs one.
      </p>
      {error === "cannot-open" && <p role="alert" style={{ color: "#ff8a8a", marginBottom: 16 }}>That academy couldn&apos;t be opened: your email is used there by someone who isn&apos;t an admin. Please contact us.</p>}

      <div style={{ display: "grid", gap: 14, maxWidth: 920 }} data-testid="account-academies">
        {academies.map((a) => {
          const st = statusOf(a);
          const plan = planName.get(a.plan_id);
          return (
            <div key={a.id} data-testid="account-academy" className="solution-box" style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 17 }}>{a.name}</div>
                <div style={{ fontSize: 13, color: "rgba(23,32,58,0.7)", marginTop: 4 }}>
                  /a/{a.slug} · {plan ? `${plan.name} plan, ${formatGBP(plan.price_pence)}/mo` : "No plan"}
                </div>
                <div style={{ fontSize: 13, marginTop: 6, color: TONE[st.tone], fontWeight: 600 }} data-testid="academy-status">{st.label}</div>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <form action={openAcademy.bind(null, a.id, undefined)}><button type="submit" className="btn-primary" data-testid="open-academy">Open →</button></form>
                {st.label === "Payment needed" && (
                  <form action={openAcademy.bind(null, a.id, "billing")}><button type="submit" className="btn-outline" data-testid="pay-academy">Pay now</button></form>
                )}
              </div>
            </div>
          );
        })}
        {academies.length === 0 && <p style={{ color: "rgba(23,32,58,0.72)" }} data-testid="no-academies">No academies yet. Create your first one below: you can describe it to the AI, choose a design, add your logo and pick a plan.</p>}
      </div>

      <div style={{ marginTop: 28, display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
        {canAdd ? (
          <Link href="/account/new" className="btn-primary" data-testid="add-academy">{academies.length === 0 ? "Create your first academy →" : "+ Add another academy"}</Link>
        ) : (
          <span style={{ color: "#ff8a8a", fontSize: 14 }} data-testid="limit-reached">You&apos;ve reached the limit of {limit} academies for this account. Contact us to raise it.</span>
        )}
        <form action={accountLogout}><button type="submit" className="btn-outline" data-testid="account-logout">Sign out</button></form>
      </div>
    </section>
  );
}
