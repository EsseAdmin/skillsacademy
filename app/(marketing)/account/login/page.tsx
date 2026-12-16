import Link from "next/link";
import { redirect } from "next/navigation";
import { accountLogin } from "@/lib/actions/accountPortal";
import { getAccountSession } from "@/lib/accountAuth";
import { AccountLoginForm } from "@/components/AccountForms";

export const dynamic = "force-dynamic";

export default async function AccountLoginPage() {
  if (await getAccountSession()) redirect("/account");
  return (
    <section style={{ paddingTop: 160, minHeight: "100vh", display: "flex", justifyContent: "center" }}>
      <div className="solution-box" style={{ maxWidth: 440, width: "100%" }}>
        <h3>Sign in to your account</h3>
        <p style={{ fontSize: 13.5, color: "rgba(23,32,58,0.7)", marginTop: -8, marginBottom: 24 }}>
          One account for all the academies your organisation runs. Add academies, pay for each plan and open any of them from here.
        </p>
        <AccountLoginForm action={accountLogin} />
        <p style={{ fontSize: 13, color: "rgba(23,32,58,0.62)", marginTop: 24 }}>
          Looking for one academy&apos;s own log-in? <Link href="/login" style={{ color: "#254a9e" }}>Go to your academy →</Link>
        </p>
        <p style={{ fontSize: 13, marginTop: 8 }}>
          No account yet? <Link href="/signup" style={{ color: "#254a9e" }}>Create your first academy →</Link>
        </p>
      </div>
    </section>
  );
}
