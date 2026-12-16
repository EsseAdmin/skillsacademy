import Link from "next/link";
import { redirect } from "next/navigation";
import { Plans, Templates } from "@/lib/queries";
import { isAiConfigured } from "@/lib/ai";
import { getAccountSession } from "@/lib/accountAuth";
import { Accounts, academyLimitFor } from "@/lib/accounts";
import AcademyWizard from "@/components/AcademyWizard";
import { termsCompany, termsSections, TERMS_VERSION } from "@/lib/terms";

export const dynamic = "force-dynamic";

// Creates an academy under the signed-in account: the same full wizard (AI, template, plan, logo ...) for the first academy
// and every "Add another academy".
export default async function NewAcademyPage({ searchParams }: { searchParams: Promise<{ plan?: string; welcome?: string }> }) {
  const account = await getAccountSession();
  if (!account) redirect("/account/login");
  const { plan, welcome } = await searchParams;
  const count = await Accounts.academyCount(account.id);
  if (count >= (await academyLimitFor(account))) redirect("/account");
  const [plans, templates] = await Promise.all([Plans.all(true), Templates.all()]);
  const firstAcademy = !account.trial_used_at;

  return (
    <section style={{ paddingTop: 130, minHeight: "100vh" }}>
      <div className="section-tag">{count === 0 ? "Your first academy" : "Add another academy"}</div>
      <h1 className="section-title" data-testid="new-academy-title">
        {welcome ? `Welcome, ${account.name}` : `Create an academy for ${account.name}`}
      </h1>
      <p className="section-sub" style={{ marginBottom: 12 }}>
        Account number <strong data-testid="account-number" style={{ color: "#9a6212", letterSpacing: 1 }}>{account.account_number}</strong>
        {welcome ? " — your organisation is registered. Now create your first academy." : "."}
      </p>
      <p style={{ fontSize: 13.5, color: "rgba(23,32,58,0.7)", marginBottom: 32, maxWidth: 720 }}>
        {firstAcademy
          ? "Your first academy has a free trial. Each academy is billed on its own plan."
          : "Each academy is billed separately on the plan you choose, starting when you pay: only your first academy has a free trial."}{" "}
        <Link href="/account" style={{ color: "#254a9e" }} data-testid="back-to-account-page">← Your academies</Link>
      </p>
      <AcademyWizard
        templates={templates}
        plans={plans}
        initialPlan={plan}
        aiEnabled={isAiConfigured()}
        terms={termsSections(termsCompany())}
        termsVersion={TERMS_VERSION}
        needTerms={account.terms_version !== TERMS_VERSION}
        firstAcademy={firstAcademy}
        defaultSector={account.sector}
        accountName={account.name}
      />
    </section>
  );
}
