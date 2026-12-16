import Link from "next/link";
import { requestAccountReset } from "@/lib/actions/accountPortal";
import { AccountForgotForm } from "@/components/AccountForms";

export default function AccountForgotPage() {
  return (
    <section style={{ paddingTop: 160, minHeight: "100vh", display: "flex", justifyContent: "center" }}>
      <div className="solution-box" style={{ maxWidth: 440, width: "100%" }}>
        <h3>Reset your account password</h3>
        <p style={{ fontSize: 13.5, color: "rgba(23,32,58,0.7)", marginTop: -8, marginBottom: 24 }}>We&apos;ll email you a link to choose a new one.</p>
        <AccountForgotForm action={requestAccountReset} />
        <p style={{ fontSize: 13, marginTop: 24 }}><Link href="/account/login" style={{ color: "#254a9e" }}>← Back to sign in</Link></p>
      </div>
    </section>
  );
}
