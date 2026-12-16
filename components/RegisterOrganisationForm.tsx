"use client";

import TermsContent from "@/components/TermsContent";
import type { TermsSection } from "@/lib/terms";
import { useActionState, useEffect, useRef, useState } from "react";
import { registerOrganisation } from "@/lib/actions/signup";
import { sendSignupEmailCode, verifySignupEmailCode } from "@/lib/actions/signupEmail";
import { safeAction } from "@/lib/safeAction";

const SECTORS = [
  { key: "business", label: "Business" },
  { key: "charity", label: "Charity / Community Org" },
  { key: "public_sector", label: "Public Sector / Government" },
];

// Registering is quick, but if the connection drops the account may already exist: say so instead of an error screen.
const safeRegister = safeAction(
  registerOrganisation,
  "That took longer than expected and the connection dropped. Your account may already have been created — try signing in to your account before registering again.",
);

/**
 * Step one: an organisation registers (company details, verified email, password, Terms). That creates its ACCOUNT, with an
 * account number. Academies are made afterwards under the account (AcademyWizard).
 */
export default function RegisterOrganisationForm({ terms, termsVersion, plan }: { terms: TermsSection[]; termsVersion: string; plan?: string }) {
  const [step, setStep] = useState(1);
  const [sector, setSector] = useState("business");
  const [companyName, setCompanyName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [addressTown, setAddressTown] = useState("");
  const [addressPostcode, setAddressPostcode] = useState("");
  const [addressCountry, setAddressCountry] = useState("");
  // The address must be proved with an emailed 6-digit code before the account can be created. `verifiedEmail` is the address
  // the proof is for: editing the email afterwards drops the verification.
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [emailProof, setEmailProof] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const emailVerified = !!emailProof && verifiedEmail === adminEmail.trim().toLowerCase();
  const [termsRead, setTermsRead] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const termsBoxRef = useRef<HTMLDivElement>(null);
  const acceptRef = useRef<HTMLInputElement>(null);
  const [state, formAction, pending] = useActionState(safeRegister, undefined);

  async function sendCode() {
    setEmailMsg(null);
    const input = formRef.current?.elements.namedItem("adminEmail") as HTMLInputElement | null;
    if (input && !input.reportValidity()) return;
    setEmailBusy(true);
    try {
      const r = await sendSignupEmailCode(adminEmail);
      if (r.ok) {
        setCodeSent(true);
        setCode("");
        setEmailMsg({ ok: true, text: `We've emailed a 6-digit code to ${adminEmail.trim()}. It works for 15 minutes.` });
      } else {
        setEmailMsg({ ok: false, text: r.error || "We couldn't send the code. Please try again." });
      }
    } catch {
      setEmailMsg({ ok: false, text: "The connection dropped. Please try again." });
    }
    setEmailBusy(false);
  }
  async function checkCode() {
    setEmailMsg(null);
    setEmailBusy(true);
    try {
      const r = await verifySignupEmailCode(adminEmail, code);
      if (r.ok && r.proof) {
        setEmailProof(r.proof);
        setVerifiedEmail(adminEmail.trim().toLowerCase());
        setEmailMsg({ ok: true, text: "Email verified." });
      } else {
        setEmailMsg({ ok: false, text: r.error || "That code isn't right." });
      }
    } catch {
      setEmailMsg({ ok: false, text: "The connection dropped. Please try again." });
    }
    setEmailBusy(false);
  }

  // React clears a form's fields after every submission (even a refused one). The tick box is controlled by state, so put
  // its box back to match once the result is in, otherwise it would look unticked while Register stays enabled.
  useEffect(() => {
    if (acceptRef.current) acceptRef.current.checked = termsAccepted;
  }, [state, termsAccepted]);
  // If the server says the email proof is no longer good (each one works once), go back to step 1 to verify again. Done
  // while rendering (React's "adjust state when a value changes" pattern) rather than in an effect.
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state?.error && /verify your email again/i.test(state.error)) {
      setEmailProof("");
      setVerifiedEmail("");
      setCodeSent(false);
      setCode("");
      setEmailMsg({ ok: false, text: state.error });
      setStep(1);
    }
  }

  function continueToTerms() {
    if (formRef.current && !formRef.current.reportValidity()) return;
    if (!emailVerified) {
      setEmailMsg({ ok: false, text: "Please verify your email with the code we send you before continuing." });
      return;
    }
    setStep(2);
    // Short terms that fit in the box without scrolling count as read straight away.
    setTimeout(() => {
      const box = termsBoxRef.current;
      if (box && box.scrollHeight - box.clientHeight <= 8) setTermsRead(true);
    }, 50);
  }
  function onTermsScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 8) setTermsRead(true);
  }

  const steps = ["Your organisation", "Terms & Conditions"];
  return (
    <div style={{ maxWidth: 880 }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 40, flexWrap: "wrap" }}>
        {steps.map((label, i) => (
          <div
            key={label}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 16px",
              borderRadius: 2,
              fontSize: 13,
              fontWeight: 600,
              background: step === i + 1 ? "var(--gold)" : "#eef0f6",
              color: step === i + 1 ? "var(--navy)" : "rgba(23,32,58,0.72)",
            }}
          >
            <span>{i + 1}</span> {label}
          </div>
        ))}
      </div>

      <form ref={formRef} action={formAction} className="solution-box" data-testid="register-form">
        <input type="hidden" name="termsVersion" value={termsVersion} />
        <input type="hidden" name="sector" value={sector} />
        {plan && <input type="hidden" name="plan" value={plan} />}
        {emailVerified && <input type="hidden" name="emailProof" value={emailProof} />}

        <div style={{ display: step === 1 ? "block" : "none" }}>
          <h3>Register your organisation</h3>
          <p style={{ fontSize: 13, color: "rgba(23,32,58,0.7)", marginTop: -12, marginBottom: 20, lineHeight: 1.6 }}>
            This creates your account and account number. Once it exists you can create your academies under it, one or many,
            each with its own design, picture, courses and plan.
          </p>
          <div style={{ display: "grid", gap: 20 }}>
            <div style={fieldLabel}>
              <span>Type of organisation</span>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8 }} role="group" aria-label="Sector">
                {SECTORS.map((s) => (
                  <button
                    type="button"
                    key={s.key}
                    aria-pressed={sector === s.key}
                    onClick={() => setSector(s.key)}
                    style={{
                      padding: "10px 18px",
                      borderRadius: 2,
                      border: sector === s.key ? "1px solid var(--gold)" : "1px solid rgba(23,32,58,0.2)",
                      background: sector === s.key ? "rgba(251,203,7,0.12)" : "transparent",
                      color: sector === s.key ? "#9a6212" : "rgba(23,32,58,0.8)",
                      cursor: "pointer",
                      fontSize: 13,
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <label style={fieldLabel}>
              Company or organisation name
              <input name="companyName" value={companyName} onChange={(e) => setCompanyName(e.target.value)} style={inputStyle} required maxLength={120} autoComplete="organization" placeholder="e.g. Brightwave Consulting Ltd" data-testid="signup-company" />
            </label>
            <label style={fieldLabel}>
              Your full name
              <input name="adminName" value={adminName} onChange={(e) => setAdminName(e.target.value)} style={inputStyle} required />
            </label>
            <div style={fieldLabel} data-testid="email-verification">
              <label style={{ display: "grid", gap: 6 }}>
                Work email
                <input name="adminEmail" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} style={inputStyle} required autoComplete="email" />
              </label>
              {emailVerified ? (
                <p data-testid="email-verified" style={{ color: "#15803d", fontSize: 13, margin: "8px 0 0" }}>✓ Email verified</p>
              ) : (
                <div style={{ marginTop: 10 }}>
                  <p style={{ fontSize: 12.5, color: "rgba(23,32,58,0.66)", margin: "0 0 8px", lineHeight: 1.6 }}>
                    We need to confirm this address before your account can be created. We&apos;ll email you a 6-digit code.
                  </p>
                  <button type="button" className="btn-outline" onClick={sendCode} disabled={emailBusy || !adminEmail.trim()} data-testid="send-code">
                    {codeSent ? "Send a new code" : "Send verification code"}
                  </button>
                  {codeSent && (
                    <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder="6-digit code"
                        aria-label="Verification code"
                        data-testid="code-input"
                        style={{ ...inputStyle, width: 160, letterSpacing: 4 }}
                      />
                      <button type="button" className="btn-primary" onClick={checkCode} disabled={emailBusy || code.length !== 6} data-testid="verify-code">
                        Verify
                      </button>
                    </div>
                  )}
                </div>
              )}
              {emailMsg && (
                <p data-testid="email-msg" style={{ fontSize: 13, margin: "8px 0 0", color: emailMsg.ok ? "rgba(23,32,58,0.8)" : "#b42318" }}>{emailMsg.text}</p>
              )}
            </div>
            <label style={fieldLabel}>
              Telephone number
              <input name="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} style={inputStyle} required minLength={7} maxLength={40} autoComplete="tel" placeholder="e.g. +44 20 7946 0000" data-testid="signup-phone" />
            </label>
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 14 }} data-testid="signup-address">
              <legend style={{ ...fieldLabel, padding: 0, marginBottom: 10 }}>Organisation address</legend>
              <input name="addressLine1" value={addressLine1} onChange={(e) => setAddressLine1(e.target.value)} style={inputStyle} required maxLength={120} autoComplete="address-line1" placeholder="Address line 1" aria-label="Address line 1" />
              <input name="addressLine2" value={addressLine2} onChange={(e) => setAddressLine2(e.target.value)} style={inputStyle} maxLength={120} autoComplete="address-line2" placeholder="Address line 2 (optional)" aria-label="Address line 2 (optional)" />
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14 }}>
                <input name="addressTown" value={addressTown} onChange={(e) => setAddressTown(e.target.value)} style={inputStyle} required maxLength={80} autoComplete="address-level2" placeholder="Town or city" aria-label="Town or city" />
                <input name="addressPostcode" value={addressPostcode} onChange={(e) => setAddressPostcode(e.target.value)} style={inputStyle} required maxLength={12} autoComplete="postal-code" placeholder="Postcode" aria-label="Postcode" />
              </div>
              <input name="addressCountry" value={addressCountry} onChange={(e) => setAddressCountry(e.target.value)} style={inputStyle} required maxLength={60} autoComplete="country-name" placeholder="Country" aria-label="Country" />
            </fieldset>
            <label style={fieldLabel}>
              Password
              <input name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} required minLength={8} autoComplete="new-password" />
            </label>
          </div>
          <div style={{ marginTop: 32, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn-primary" onClick={continueToTerms} data-testid="to-terms">
              Continue
            </button>
            <span style={{ fontSize: 13, color: "rgba(23,32,58,0.66)" }}>
              Already registered? <a href="/account/login" style={{ color: "#254a9e" }} data-testid="register-signin-link">Sign in to your account</a>
            </span>
          </div>
        </div>

        <div style={{ display: step === 2 ? "block" : "none" }} data-testid="terms-step">
          <h3>Terms &amp; Conditions</h3>
          <p style={{ fontSize: 13, color: "rgba(23,32,58,0.7)", marginTop: -12, marginBottom: 16 }}>
            Please read the terms for creating and running an academy on SkillsAcademy.ai (version {termsVersion}).{" "}
            <a href="/terms" target="_blank" rel="noopener" style={{ color: "#254a9e" }}>Open them in a new page</a>. How we handle personal data is in our{" "}
            <a href="/privacy" target="_blank" rel="noopener" style={{ color: "#254a9e" }}>privacy notice</a>.
          </p>
          <div
            ref={termsBoxRef}
            onScroll={onTermsScroll}
            tabIndex={0}
            role="region"
            aria-label="Terms and Conditions"
            data-testid="terms-box"
            style={{ maxHeight: 340, overflowY: "auto", border: "1px solid rgba(23,32,58,0.2)", background: "#f6f7fb", padding: "18px 20px" }}
          >
            <TermsContent sections={terms} />
          </div>
          <p style={{ fontSize: 12.5, color: termsRead ? "rgba(23,32,58,0.62)" : "#9a6212", marginTop: 10 }} data-testid="terms-hint">
            {termsRead ? "Thank you for reading to the end." : "Scroll to the end of the terms to enable the tick box."}
          </p>
          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 14, fontSize: 13.5, color: "rgba(23,32,58,0.9)", opacity: termsRead ? 1 : 0.5 }}>
            <input
              ref={acceptRef}
              type="checkbox"
              name="acceptTerms"
              data-testid="terms-accept"
              disabled={!termsRead}
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              style={{ marginTop: 3 }}
            />
            <span>
              I have read and agree to the Terms &amp; Conditions on behalf of {companyName || "my organisation"}, and I confirm I am authorised to do so.
            </span>
          </label>
          {state?.error && (
            <p style={{ color: "#b42318", fontSize: 13.5, marginTop: 16 }} data-testid="signup-error">{state.error}</p>
          )}
          <div style={{ marginTop: 28, display: "flex", gap: 12 }}>
            <button type="button" className="btn-outline" onClick={() => setStep(1)}>
              ← Back
            </button>
            <button type="submit" className="btn-primary" disabled={pending || !termsAccepted} data-testid="register-submit">
              {pending ? "Creating your account…" : "Register my organisation →"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  fontSize: 13,
  fontWeight: 600,
  color: "rgba(23,32,58,0.82)",
};

const inputStyle: React.CSSProperties = {
  background: "#ffffff",
  border: "1px solid rgba(23,32,58,0.2)",
  borderRadius: 2,
  padding: "12px 14px",
  color: "#12183a",
  fontSize: 14,
  fontWeight: 400,
};
