"use client";

import TermsContent from "@/components/TermsContent";
import type { TermsSection } from "@/lib/terms";
import { useActionState, useEffect, useRef, useState } from "react";
import { createAcademy } from "@/lib/actions/accountAcademy";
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
// error screen, and point at the account page where every academy is listed.
const safeCreate = safeAction(
  createAcademy,
  "That took longer than expected and the connection dropped. Your academy may already have been created — check your account page before creating it again.",
);

/**
 * The academy-creation wizard, used for every academy under an account (the first one right after registering, and each
 * "Add another academy"): language, optional "Describe your academy" AI, template, plan, logo/picture and, only when the
 * account hasn't accepted the current Terms, the Terms & Conditions.
 */
export default function AcademyWizard({
  templates,
  plans,
  initialPlan,
  aiEnabled,
  terms,
  termsVersion,
  needTerms,
  firstAcademy,
  defaultSector,
  accountName,
}: {
  templates: Template[];
  plans: Plan[];
  initialPlan?: string;
  aiEnabled: boolean;
  terms: TermsSection[];
  termsVersion: string;
  /** The account has not accepted the Terms & Conditions version that is published now. */
  needTerms: boolean;
  /** The account's first academy gets its free trial; later ones are billed from the start. */
  firstAcademy: boolean;
  defaultSector: string;
  accountName: string;
}) {
  const [step, setStep] = useState(1);
  const [orgName, setOrgName] = useState("");
  const [slug, setSlug] = useState("");
  const [sector, setSector] = useState(defaultSector);
  const [language, setLanguage] = useState<Lang>("en");
  const [templateKey, setTemplateKey] = useState(templates[0]?.key || "");
  const [planKey, setPlanKey] = useState(initialPlan && plans.some((p) => p.key === initialPlan) ? initialPlan : plans[1]?.key || plans[0]?.key || "");
  const [termsRead, setTermsRead] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const termsBoxRef = useRef<HTMLDivElement>(null);
  const acceptRef = useRef<HTMLInputElement>(null);

  const [state, formAction, pending] = useActionState(safeCreate, undefined);
  // React clears a form's fields after every submission (even a refused one). The tick box is controlled by state, so put
  // its box back to match once the result is in, otherwise it would look unticked while Create stays enabled.
  useEffect(() => {
    if (acceptRef.current) acceptRef.current.checked = termsAccepted;
  }, [state, termsAccepted]);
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

  const steps = needTerms ? ["Academy", "Design Template", "Plan", "Logo & picture", "Terms & Conditions"] : ["Academy", "Design Template", "Plan", "Logo & picture"];
  const lastStep = steps.length;

  function next() {
    setStep((s) => Math.min(lastStep, s + 1));
  }
  function back() {
    setStep((s) => Math.max(1, s - 1));
  }

  const canContinueStep1 = orgName.trim().length > 1;
  const canContinueStep2 = !!templateKey;
  const canContinueStep3 = !!planKey;

  // Step 4 -> 5 (only when the Terms need accepting).
  function continueToTerms() {
    if (formRef.current && !formRef.current.reportValidity()) return;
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
              background: step === i + 1 ? "var(--gold)" : "#eef0f6",
              color: step === i + 1 ? "var(--navy)" : "rgba(23,32,58,0.72)",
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
            <p style={{ fontSize: 12.5, color: "rgba(23,32,58,0.66)", margin: "4px 0 0", lineHeight: 1.6 }}>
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
                    border: language === l.code ? "1px solid var(--gold)" : "1px solid rgba(23,32,58,0.2)",
                    background: language === l.code ? "rgba(251,203,7,0.12)" : "transparent",
                    color: language === l.code ? "#9a6212" : "rgba(23,32,58,0.8)",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ margin: "28px 0", borderTop: "1px solid rgba(23,32,58,0.12)" }} />
          {aiEnabled && (
            <>
          <h3>✨ Describe your academy (optional)</h3>
          <p style={{ fontSize: 13, color: "rgba(23,32,58,0.7)", marginTop: -8, marginBottom: 16, lineHeight: 1.6 }}>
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
            {aiState?.error && <p style={{ color: "#b42318", fontSize: 13, marginTop: 8 }}>{aiState.error}</p>}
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
                border: "1px solid rgba(23,32,58,0.2)",
                borderRadius: 4,
                background: "#f6f7fb",
              }}
            >
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
                {[aiPlan.template.primary_color, aiPlan.template.secondary_color, aiPlan.template.accent_color].map((c, i) => (
                  <div key={i} style={{ width: 20, height: 20, borderRadius: "50%", background: c, border: "1px solid rgba(23,32,58,0.22)" }} />
                ))}
                <strong style={{ fontSize: 13 }}>{aiPlan.template.name}</strong>
              </div>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{aiPlan.heroHeadline}</div>
              <div style={{ fontSize: 13, color: "rgba(23,32,58,0.72)", marginBottom: 8 }}>{aiPlan.heroTagline}</div>
              {aiPlan.courses.length > 0 && (
                <div style={{ fontSize: 12.5, color: "rgba(23,32,58,0.8)" }}>
                  <strong>Courses:</strong> {aiPlan.courses.map((c) => c.title).join(", ")}
                </div>
              )}
              <p style={{ fontSize: 11.5, color: "rgba(23,32,58,0.62)", marginTop: 10 }}>
                Filled in your organisation name and web address below from this — feel free to edit them. You&apos;ll
                choose whether to use this colour theme on the next step.
              </p>
            </div>
          )}

          <div style={{ margin: "28px 0", borderTop: "1px solid rgba(23,32,58,0.12)" }} />
            </>
          )}
          <h3>Tell us about this academy</h3>
          <div style={{ display: "grid", gap: 20, marginTop: 24 }}>
            <label style={fieldLabel}>
              Academy name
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
                <span style={{ color: "rgba(23,32,58,0.66)", fontSize: 14 }}>skillsacademy.ai/a/</span>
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
                  background: "#f6f7fb",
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
                  <div style={{ fontSize: 12.5, color: "rgba(23,32,58,0.7)", lineHeight: 1.5 }}>Generated from your description</div>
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
                  background: "#f6f7fb",
                }}
              >
                <div style={{ height: 80, background: `linear-gradient(135deg, ${t.primary_color}, ${t.secondary_color})`, position: "relative" }}>
                  <div style={{ position: "absolute", bottom: 8, left: 12, width: 28, height: 8, background: t.accent_color, borderRadius: 2 }} />
                </div>
                <div style={{ padding: "14px 16px" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{t.name}</div>
                  <div style={{ fontSize: 12.5, color: "rgba(23,32,58,0.7)", lineHeight: 1.5 }}>{t.description}</div>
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
          {!firstAcademy && (
            <p style={{ fontSize: 13, color: "rgba(23,32,58,0.7)", marginTop: -8, marginBottom: 16 }} data-testid="billed-from-start-note">
              Only the first academy on an account has a free trial. This one is billed on its own plan from the start: you pay for it on its Billing page after it is created, and it can be published once paid.
            </p>
          )}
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
                  <div className="tier-trial">{firstAcademy ? planTrialPhrase(p.trial_days) : "Billed from the start"}</div>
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

      {step >= 4 && (
        <form ref={formRef} action={formAction} className="solution-box">
          <input type="hidden" name="termsVersion" value={termsVersion} />
          <input type="hidden" name="orgName" value={orgName} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="sector" value={sector} />
          <input type="hidden" name="language" value={language} />
          <input type="hidden" name="template" value={templateKey} />
          <input type="hidden" name="plan" value={planKey} />
          {aiPlan && <input type="hidden" name="aiPlan" value={JSON.stringify(aiPlan)} />}
          {aiPlan && <input type="hidden" name="useAiTemplate" value={useAiTemplate ? "1" : "0"} />}
          {/* Step 4's fields stay in the form (hidden) while step 5 is showing, so they are still submitted. */}
          <div style={{ display: step === 4 ? "block" : "none" }} data-testid="logo-step">
            <h3>Logo &amp; picture</h3>
            <p style={{ fontSize: 13, color: "rgba(23,32,58,0.7)", marginTop: -12, marginBottom: 20 }}>
              Add {orgName || "your academy"}&apos;s logo or picture now, or skip this and add it later under Academy Site. It is created under {accountName}.
            </p>
            {aiPlan && (
              <p style={{ fontSize: 12.5, color: "rgba(23,32,58,0.66)", marginTop: -8, marginBottom: 16 }}>
                We&apos;ll also add the headline, tagline{aiPlan.courses.length ? " and courses" : ""} from your AI-generated
                plan{useAiTemplate ? " using its colour theme" : ""} once your academy is created. You then add each course&apos;s modules yourself or with the Content agent.
              </p>
            )}
            <label style={fieldLabel}>
              Logo or picture <span style={{ fontWeight: 400, color: "rgba(23,32,58,0.62)" }}>(optional — PNG, JPG, SVG or WebP under 2MB)</span>
              <input name="logo" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" style={{ ...inputStyle, padding: "9px 12px" }} data-testid="signup-logo" />
            </label>
            {state?.error && !needTerms && (
              <p style={{ color: "#b42318", fontSize: 13.5, marginTop: 16 }} data-testid="signup-error">{state.error}</p>
            )}
            <div style={{ marginTop: 32, display: "flex", gap: 12 }}>
              <button type="button" className="btn-outline" onClick={back}>
                ← Back
              </button>
              {needTerms ? (
                <button type="button" className="btn-primary" onClick={continueToTerms} data-testid="to-terms">
                  Continue
                </button>
              ) : (
                <button type="submit" className="btn-primary" disabled={pending} data-testid="create-academy">
                  {pending ? "Creating your academy…" : "Create My Academy →"}
                </button>
              )}
            </div>
          </div>

          {needTerms && (
            <div style={{ display: step === 5 ? "block" : "none" }} data-testid="terms-step">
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
                  I have read and agree to the Terms &amp; Conditions on behalf of {accountName}, and I confirm I am authorised to do so.
                </span>
              </label>
              {state?.error && (
                <p style={{ color: "#b42318", fontSize: 13.5, marginTop: 16 }} data-testid="signup-error">{state.error}</p>
              )}
              <div style={{ marginTop: 28, display: "flex", gap: 12 }}>
                <button type="button" className="btn-outline" onClick={back}>
                  ← Back
                </button>
                <button type="submit" className="btn-primary" disabled={pending || !termsAccepted} data-testid="create-academy">
                  {pending ? "Creating your academy…" : "Create My Academy →"}
                </button>
              </div>
            </div>
          )}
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
