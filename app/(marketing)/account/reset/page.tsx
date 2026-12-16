import Link from "next/link";
import { resetAccountPassword } from "@/lib/actions/accountPortal";
import { accountForResetToken } from "@/lib/accounts";
import { AccountResetForm } from "@/components/AccountForms";

export const dynamic = "force-dynamic";

export default async function AccountResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  const valid = !!(await accountForResetToken(token));
  return (
    <section style={{ paddingTop: 160, minHeight: "100vh", display: "flex", justifyContent: "center" }}>
      <div className="solution-box" style={{ maxWidth: 440, width: "100%" }}>
        <h3>Choose a new password</h3>
        {valid ? (
          <AccountResetForm action={resetAccountPassword} token={token} />
        ) : (
          <p data-testid="reset-invalid" style={{ color: "#b42318", fontSize: 14 }}>
            This link has expired or was already used. <Link href="/account/forgot" style={{ color: "#254a9e" }}>Ask for a new one →</Link>
          </p>
        )}
      </div>
    </section>
  );
}
