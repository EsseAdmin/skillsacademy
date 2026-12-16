import { redirect } from "next/navigation";
import RegisterOrganisationForm from "@/components/RegisterOrganisationForm";
import { getAccountSession } from "@/lib/accountAuth";
import { Plans } from "@/lib/queries";
import { summariseTrials } from "@/lib/trial";
import { termsCompany, termsSections, TERMS_VERSION } from "@/lib/terms";

export const dynamic = "force-dynamic";

// The start of getting an academy: register the organisation to get an account. Academies are created under the account.
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const { plan } = await searchParams;
  // Already registered and signed in: go straight to making an academy under the account.
  if (await getAccountSession()) redirect(`/account/new${plan ? `?plan=${encodeURIComponent(plan)}` : ""}`);
  const trial = summariseTrials(await Plans.all(true));

  return (
    <section style={{ paddingTop: 140, minHeight: "100vh" }}>
      <div className="section-tag">Get started</div>
      <h1 className="section-title">Register your organisation</h1>
      <p className="section-sub" style={{ marginBottom: 40 }}>
        {trial.hasTrial
          ? `First your organisation gets an account, then you create your academies under it. Your first academy has a free trial: you won't be charged until your ${trial.phrase} ends.`
          : "First your organisation gets an account, then you create your academies under it."}
      </p>
      <RegisterOrganisationForm terms={termsSections(termsCompany())} termsVersion={TERMS_VERSION} plan={plan} />
    </section>
  );
}
