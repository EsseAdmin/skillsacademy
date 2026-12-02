"use client";

import TermsContent from "@/components/TermsContent";
import type { TermsSection } from "@/lib/terms";
import { useActionState, useEffect, useRef, useState } from "react";
import { signupAcademy } from "@/lib/actions/signup";
import { sendSignupEmailCode, verifySignupEmailCode } from "@/lib/actions/signupEmail";
import { generateSignupAcademyPlan } from "@/lib/actions/aiAcademy";
import { safeAction } from "@/lib/safeAction";
import { formatGBP } from "@/lib/utils";
import { planTrialPhrase } from "@/lib/trial";
import { LANGUAGES, type Lang } from "@/lib/i18n";
import type { AcademyPlan } from "@/lib/ai";

function slugify(input: string) {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

interface Template {
  id: string;
  key: string;
  name: string;
  description: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
}
interface Plan {
  id: string;
  key: string;
  name: string;
  price_pence: number;
  trial_days: number;
  features_json: string;
}

const SECTORS = [
  { key: "business", label: "Business" },
  { key: "charity", label: "Charity / Community Org" },
  { key: "public_sector", label: "Public Sector / Government" },
];

const safeGenerate = safeAction(
  generateSignupAcademyPlan,
  "That took too long or the connection dropped. Please try again with a shorter description, or fill in the details manually below.",
);

// Creating the academy (and, with AI, its starter content) is one long server
// request. If the connection drops or the host gives up partway, the academy
// may already exist — so say that instead of replacing the page with an
// error screen, and point at login.
const safeSignup = safeAction(
  signupAcademy,
  "That took longer than expected and the connection dropped. Your academy may already have been created — try logging in with the email and password you just entered before signing up again.",
);

export default function SignupWizard({
  templates,
  plans,
  initialPlan,
  aiEnabled,
  terms,
  termsVersion,
}: {
  templates: Template[];
  plans: Plan[];
  initialPlan?: string;
  aiEnabled: boolean;
  terms: TermsSection[];
  termsVersion: string;
}) {
  const [step, setStep] = useState(1);
  const [orgName, setOrgName] = useState("");
  const [slug, setSlug] = useState("");
  const [sector, setSector] = useState("business");
  const [language, setLanguage] = useState<Lang>("en");
  const [templateKey, setTemplateKey] = useState(templates[0]?.key || "");
  const [planKey, setPlanKey] = useState(initialPlan && plans.some((p) => p.key === initialPlan) ? initialPlan : plans[1]?.key || plans[0]?.key || "");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [phone, setPhone] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [addressTown, setAddressTown] = useState("");
  const [addressPostcode, setAddressPostcode] = useState("");
  const [addressCountry, setAddressCountry] = useState("");
  // Email check: the address must be proved with an emailed 6-digit code before the academy can be created. `verifiedEmail`
  // is the address the proof is for: editing the email afterwards drops the verification.
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [emailProof, setEmailProof] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const emailVerified = !!emailProof && verifiedEmail === adminEmail.trim().toLowerCase();

  async function sendCode() {
    setEmailMsg(null);
    if (formRef.current) {
      const input = formRef.current.elements.namedItem("adminEmail") as HTMLInputElement | null;
      if (input && !input.reportValidity()) return;
    }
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
  const [termsRead, setTermsRead] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const termsBoxRef = useRef<HTMLDivElement>(null);
  const acceptRef = useRef<HTMLInputElement>(null);

  const [state, formAction, pending] = useActionState(safeSignup, undefined);
  // React clears a form's fields after every submission (even a refused one). The tick box is controlled by state, so put
  // its box back to match once the result is in, otherwise it would look unticked while Create stays enabled.
  useEffect(() => {
    if (acceptRef.current) acceptRef.current.checked = termsAccepted;
  }, [state, termsAccepted]);
  // If the server says the email proof is no longer good (each one works once), go back to step 4 to verify again.
  useEffect(() => {
    if (state?.error && /verify your email again/i.test(state.error)) {
      setEmailProof("");
      setVerifiedEmail("");
      setCodeSent(false);
      setCode("");
      setEmailMsg({ ok: false, text: state.error });
      setStep(4);
    }
  }, [state]);

  // "Describe your academy" AI step — entirely optional. Generating a
  // plan only ever fills in step 1's org name/slug (if the admin hasn't
  // already typed their own) and, once the admin actually submits the
  // final form in step 4, adds the generated homepage copy/courses to the
  // real academy that gets created — see lib/actions/signup.ts.
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiState, aiFormAction, aiPending] = useActionState(safeGenerate, undefined);
  const [useAiTemplate, setUseAiTemplate] = useState(true);
  // Tracks which generated plan we've already reacted to, so the
  // pre-fill below runs exactly once per new plan rather than on every
  // render — following React's documented pattern for adjusting state in
  // response to a changing value ("Adjusting state when a prop changes")
  // by branching during render instead of inside a useEffect.
  const [seenPlan, setSeenPlan] = useState<AcademyPlan | null>(null);
  const aiPlan = aiState?.plan ?? null;
  if (aiPlan && aiPlan !== seenPlan) {
    setSeenPlan(aiPlan);
    setUseAiTemplate(true);
    if (!orgName.trim()) {
      setOrgName(aiPlan.academyName);
      setSlug(aiPlan.slugSuggestion || slugify(aiPlan.academyName));
    }
  }

  const steps = ["Organisation", "Design Template", "Plan", "Your Account", "Terms & Conditions"];

  function next() {
    setStep((s) => Math.min(5, s + 1));
  }
  function back() {
    setStep((s) => Math.max(1, s - 1));
  }

  const canContinueStep1 = orgName.trim().length > 1;
  const canContinueStep2 = !!templateKey;
  const canContinueStep3 = !!planKey;

  // Step 4 -> 5: the account details are checked first (the form's own required/email/length rules).
  function continueToTerms() {
    if (formRef.current && !formRef.current.reportValidity()) return;
    if (!emailVerified) {
      setEmailMsg({ ok: false, text: "Please verify your email with the code we send you before continuing." });
      return;
    }
    next(); // once the terms have been read to the end, going Back and Continue again doesn't make anyone re-scroll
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
              background: step === i + 1 ? "var(--gold)" : "rgba(255,255,255,0.06)",
              color: step === i + 1 ? "var(--navy)" : "rgba(255,255,255,0.6)",
            }}
          >
            <span>{i + 1}</span> {label}
          </div>
        ))}
      </div>

      {step === 1 && (
        <div className="solution-box">
          <div style={fieldLabel} data-testid="language-picker">
            <span>Academy language</span>
            <p style={{ fontSize: 12.5, color: "rgba(255,255,255,0.5)", margin: "4px 0 0", lineHeight: 1.6 }}>
              Your learners will see their site, sign-in pages and emails in this language, and AI-written content will use it too.
              You can change it later in Settings.
            </p>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 10 }} role="group" aria-label="Academy language">
              {LANGUAGES.map((l) => (
                <button
                  type="button"
                  key={l.code}
                  aria-pressed={language === l.code}
                  onClick={() => setLanguage(l.code)}
                  data-testid={`language-${l.code}`}
                  style={{
                    padding: "10px 18px",
                    borderRadius: 2,
                    border: language === l.code ? "1px solid var(--gold)" : "1px solid rgba(255,255,255,0.15)",
                    background: language === l.code ? "rgba(251,203,7,0.12)" : "transparent",
                    color: language === l.code ? "var(--gold)" : "rgba(255,255,255,0.7)",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ margin: "28px 0", borderTop: "1px solid rgba(255,255,255,0.1)" }} />
          {aiEnabled && (
            <>
          <h3>✨ Describe your academy (optional)</h3>
          <p style={{ fontSize: 13, color: "rgba(255,255,255,0.55)", marginTop: -8, marginBottom: 16, lineHeight: 1.6 }}>
            Tell us what you&apos;re building in a sentence or two and we&apos;ll draft a name, colour theme,
            homepage copy, and a starter course outline for you to review — every part of it can still be changed
            afterward using the same tools as any other academy.
          </p>
          <form action={aiFormAction}>
            <input type="hidden" name="language" value={language} />
            <textarea
              name="prompt"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              rows={3}
              placeholder="e.g. A workplace safety training academy for construction firms — professional and trustworthy, navy and orange."
              style={{ ...inputStyle, width: "100%", resize: "vertical", boxSizing: "border-box" }}
            />
            {aiState?.error && <p style={{ color: "#ff6b6b", fontSize: 13, marginTop: 8 }}>{aiState.error}</p>}
            <div style={{ marginTop: 12 }}>
              <button type="submit" className="btn-outline" disabled={aiPending || !aiPrompt.trim()}>
                {aiPending ? "Generating…" : "✨ Generate with AI"}
              </button>
            </div>
          </form>

          {aiPlan && (
            <div
              style={{
                marginTop: 20,
                padding: 16,
                border: "1px solid rgba(255,255,255,0.15)",
                borderRadius: 4,
                background: "rgba(255,255,255,0.03)",
              }}
            >
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
                {[aiPlan.template.primary_color, aiPlan.template.secondary_color, aiPlan.template.accent_color].map((c, i) => (
                  <div key={i} style={{ width: 20, height: 20, borderRadius: "50%", background: c, border: "1px solid rgba(255,255,255,0.2)" }} />
                ))}
                <strong style={{ fontSize: 13 }}>{aiPlan.template.name}</strong>
              </div>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{aiPlan.heroHeadline}</div>
              <div style={{ fontSize: 13, color: "rgba(255,255,255,0.6)", marginBottom: 8 }}>{aiPlan.heroTagline}</div>
              {aiPlan.courses.length > 0 && (
                <div style={{ fontSize: 12.5, color: "rgba(255,255,255,0.7)" }}>
                  <strong>Courses:</strong> {aiPlan.courses.map((c) => c.title).join(", ")}
                </div>
              )}
              <p style={{ fontSize: 11.5, color: "rgba(255,255,255,0.4)", marginTop: 10 }}>
                Filled in your organisation name and web address below from this — feel free to edit them. You&apos;ll
                choose whether to use this colour theme on the next step.
              </p>
            </div>
          )}

          <div style={{ margin: "28px 0", borderTop: "1px solid rgba(255,255,255,0.1)" }} />
            </>
          )}
          <h3>Tell us about your organisation</h3>
          <div style={{ display: "grid", gap: 20, marginTop: 24 }}>
            <label style={fieldLabel}>
              Organisation name
              <input
                className="wizard-input"
                value={orgName}
                onChange={(e) => {
                  setOrgName(e.target.value);
                  if (!slug) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""));
                }}
                placeholder="e.g. Brightwave Consulting"
                style={inputStyle}
              />
            </label>
            <label style={fieldLabel}>
              Choose your academy web address
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 14 }}>skillsacademy.ai/a/</span>
                <input
                  className="wizard-input"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))}
                  placeholder="brightwave"
                  style={{ ...inputStyle, flex: 1 }}
                />
              </div>
            </label>
            <div style={fieldLabel}>
              <span>Sector</span>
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
                      border: sector === s.key ? "1px solid var(--gold)" : "1px solid rgba(255,255,255,0.15)",
                      background: sector === s.key ? "rgba(251,203,7,0.12)" : "transparent",
                      color: sector === s.key ? "var(--gold)" : "rgba(255,255,255,0.7)",
                      cursor: "pointer",
                      fontSize: 13,
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div style={{ marginTop: 32 }}>
            <button type="button" className="btn-primary" disabled={!canContinueStep1} onClick={next}>
              Continue →
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div>
          <h3 style={{ marginBottom: 20 }}>Choose a design template</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 16 }}>
            {aiPlan && (
              <button
                type="button"
                onClick={() => setUseAiTemplate(true)}
                style={{
                  textAlign: "left",
                  border: useAiTemplate ? "2px solid var(--gold)" : "2px solid transparent",
                  borderRadius: 4,
                  padding: 0,
                  cursor: "pointer",
                  overflow: "hidden",
                  background: "rgba(255,255,255,0.03)",
                }}
              >
                <div
                  style={{
                    height: 80,
                    background: `linear-gradient(135deg, ${aiPlan.template.primary_color}, ${aiPlan.template.secondary_color})`,
                    position: "relative",
                  }}
                >
                  <div style={{ position: "absolute", bottom: 8, left: 12, width: 28, height: 8, background: aiPlan.template.accent_color, borderRadius: 2 }} />
                  <span
                    style={{
                      position: "absolute",
                      top: 8,
                      right: 8,
                      fontSize: 10,
                      fontWeight: 700,
                      background: "var(--gold)",
                      color: "var(--navy)",
                      borderRadius: 999,
                      padding: "2px 8px",
                    }}
                  >
                    ✨ AI
                  </span>
                </div>
                <div style={{ padding: "14px 16px" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{aiPlan.template.name}</div>
                  <div style={{ fontSize: 12.5, color: "rgba(255,255,255,0.55)", lineHeight: 1.5 }}>Generated from your description</div>
                </div>
              </button>
            )}
            {templates.map((t) => (
              <button
                type="button"
                key={t.key}
                onClick={() => {
                  setTemplateKey(t.key);
                  setUseAiTemplate(false);
                }}
                style={{
                  textAlign: "left",
                  border: templateKey === t.key && !useAiTemplate ? "2px solid var(--gold)" : "2px solid transparent",
                  borderRadius: 4,
                  padding: 0,
                  cursor: "pointer",
                  overflow: "hidden",
                  background: "rgba(255,255,255,0.03)",
                }}
              >
                <div style={{ height: 80, background: `linear-gradient(135deg, ${t.primary_color}, ${t.secondary_color})`, position: "relative" }}>
                  <div style={{ position: "absolute", bottom: 8, left: 12, width: 28, height: 8, background: t.accent_color, borderRadius: 2 }} />
                </div>
                <div style={{ padding: "14px 16px" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{t.name}</div>
                  <div style={{ fontSize: 12.5, color: "rgba(255,255,255,0.55)", lineHeight: 1.5 }}>{t.description}</div>
                </div>
              </button>
            ))}
          </div>
          <div style={{ marginTop: 32, display: "flex", gap: 12 }}>
            <button type="button" className="btn-outline" onClick={back}>
              ← Back
            </button>
            <button type="button" className="btn-primary" disabled={!canContinueStep2} onClick={next}>
              Continue →
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          <h3 style={{ marginBottom: 20 }}>Choose your plan</h3>
          <div className="tiers-grid" style={{ marginTop: 0 }}>
            {plans.map((p, i) => {
              const features: string[] = JSON.parse(p.features_json);
              const selected = planKey === p.key;
              return (
                <button
                  type="button"
                  key={p.key}
                  onClick={() => setPlanKey(p.key)}
                  className={`tier-card${i === 1 ? " featured" : ""}`}
                  style={{
                    textAlign: "left",
                    cursor: "pointer",
                    outline: selected ? "3px solid var(--gold)" : "none",
                    outlineOffset: 2,
                  }}
                >
                  <div className="tier-num">Plan</div>
                  <div className="tier-title">{p.name}</div>
                  <div className="tier-price">
                    {formatGBP(p.price_pence)}
                    <span>/month</span>
                  </div>
                  <div className="tier-trial">{planTrialPhrase(p.trial_days)}</div>
                  <ul className="tier-features">
                    {features.slice(0, 4).map((f) => (
                      <li key={f}>
                        <span className="check">✦</span> {f}
                      </li>
                    ))}
                  </ul>
                </button>
              );
            })}
          </div>
          <div style={{ marginTop: 32, display: "flex", gap: 12 }}>
            <button type="button" className="btn-outline" onClick={back}>
              ← Back
            </button>
            <button type="button" className="btn-primary" disabled={!canContinueStep3} onClick={next}>
              Continue →
            </button>
          </div>
        </div>
      )}

      {(step === 4 || step === 5) && (
        <form ref={formRef} action={formAction} className="solution-box">
          <input type="hidden" name="termsVersion" value={termsVersion} />
          {/* Step 4's fields stay in the form (hidden) while step 5 is showing, so they are still submitted. */}
          <div style={{ display: step === 4 ? "block" : "none" }}>
          <h3>Create your admin account</h3>
          <p style={{ fontSize: 13, color: "rgba(255,255,255,0.55)", marginTop: -12, marginBottom: 20 }}>
            You&apos;ll be the first Academy Admin for {orgName || "your academy"}.
          </p>
          <input type="hidden" name="orgName" value={orgName} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="sector" value={sector} />
          <input type="hidden" name="language" value={language} />
          <input type="hidden" name="template" value={templateKey} />
          <input type="hidden" name="plan" value={planKey} />
          {aiPlan && <input type="hidden" name="aiPlan" value={JSON.stringify(aiPlan)} />}
          {aiPlan && <input type="hidden" name="useAiTemplate" value={useAiTemplate ? "1" : "0"} />}
          {aiPlan && (
            <p style={{ fontSize: 12.5, color: "rgba(255,255,255,0.5)", marginTop: -12, marginBottom: 4 }}>
              We&apos;ll also add the headline, tagline{aiPlan.courses.length ? " and courses" : ""} from your AI-generated
              plan{useAiTemplate ? " using its colour theme" : ""} once your academy is created. You then add each course&apos;s modules yourself or with the Content agent.
            </p>
          )}
          <div style={{ display: "grid", gap: 20 }}>
            <label style={fieldLabel}>
              Company name <span style={{ fontWeight: 400, color: "rgba(255,255,255,0.45)" }}>(optional)</span>
              <input name="companyName" value={companyName} onChange={(e) => setCompanyName(e.target.value)} style={inputStyle} maxLength={120} autoComplete="organization" placeholder="e.g. Brightwave Consulting Ltd" data-testid="signup-company" />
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
                <p data-testid="email-verified" style={{ color: "#4ade80", fontSize: 13, margin: "8px 0 0" }}>✓ Email verified</p>
              ) : (
                <div style={{ marginTop: 10 }}>
                  <p style={{ fontSize: 12.5, color: "rgba(255,255,255,0.5)", margin: "0 0 8px", lineHeight: 1.6 }}>
                    We need to confirm this address before your academy can be created. We&apos;ll email you a 6-digit code.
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
                <p data-testid="email-msg" style={{ fontSize: 13, margin: "8px 0 0", color: emailMsg.ok ? "rgba(255,255,255,0.7)" : "#f87171" }}>{emailMsg.text}</p>
              )}
              {emailVerified && <input type="hidden" name="emailProof" value={emailProof} />}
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
              Company logo <span style={{ fontWeight: 400, color: "rgba(255,255,255,0.45)" }}>(optional — PNG, JPG, SVG or WebP under 2MB)</span>
              <input name="logo" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" style={{ ...inputStyle, padding: "9px 12px" }} data-testid="signup-logo" />
            </label>
            <label style={fieldLabel}>
              Password
              <input name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} required minLength={8} />
            </label>
          </div>
          <div style={{ marginTop: 32, display: "flex", gap: 12 }}>
            <button type="button" className="btn-outline" onClick={back}>
              ← Back
            </button>
            <button type="button" className="btn-primary" onClick={continueToTerms} data-testid="to-terms">
              Continue
            </button>
          </div>
          </div>

          <div style={{ display: step === 5 ? "block" : "none" }} data-testid="terms-step">
            <h3>Terms &amp; Conditions</h3>
            <p style={{ fontSize: 13, color: "rgba(255,255,255,0.55)", marginTop: -12, marginBottom: 16 }}>
              Please read the terms for creating and running an academy on SkillsAcademy.ai (version {termsVersion}).{" "}
              <a href="/terms" target="_blank" rel="noopener" style={{ color: "var(--gold)" }}>Open them in a new page</a>. How we handle personal data is in our{" "}
              <a href="/privacy" target="_blank" rel="noopener" style={{ color: "var(--gold)" }}>privacy notice</a>.
            </p>
            <div
              ref={termsBoxRef}
              onScroll={onTermsScroll}
              tabIndex={0}
              role="region"
              aria-label="Terms and Conditions"
              data-testid="terms-box"
              style={{ maxHeight: 340, overflowY: "auto", border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.03)", padding: "18px 20px" }}
            >
              <TermsContent sections={terms} />
            </div>
            <p style={{ fontSize: 12.5, color: termsRead ? "rgba(255,255,255,0.45)" : "var(--gold)", marginTop: 10 }} data-testid="terms-hint">
              {termsRead ? "Thank you for reading to the end." : "Scroll to the end of the terms to enable the tick box."}
            </p>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 14, fontSize: 13.5, color: "rgba(255,255,255,0.85)", opacity: termsRead ? 1 : 0.5 }}>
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
                I have read and agree to the Terms &amp; Conditions on behalf of {orgName || "my organisation"}, and I confirm I am authorised to do so.
              </span>
            </label>
            {state?.error && (
              <p style={{ color: "#ff6b6b", fontSize: 13.5, marginTop: 16 }} data-testid="signup-error">{state.error}</p>
            )}
            <div style={{ marginTop: 28, display: "flex", gap: 12 }}>
              <button type="button" className="btn-outline" onClick={back}>
                ← Back
              </button>
              <button type="submit" className="btn-primary" disabled={pending || !termsAccepted}>
                {pending ? "Creating your academy…" : "Create My Academy →"}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  fontSize: 13,
  fontWeight: 600,
  color: "rgba(255,255,255,0.75)",
};

const inputStyle: React.CSSProperties = {
  background: "rgba(255,255,255,0.05)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: 2,
  padding: "12px 14px",
  color: "#fff",
  fontSize: 14,
  fontWeight: 400,
};
