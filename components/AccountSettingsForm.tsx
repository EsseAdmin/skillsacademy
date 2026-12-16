"use client";

import { useActionState, useState } from "react";
import { safeAction } from "@/lib/safeAction";
import { updateAccountSettings, sendEmailChangeCode, verifyEmailChangeCode } from "@/lib/actions/account";

export interface AccountInitial {
  companyName: string;
  adminName: string;
  academyName: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  town: string;
  postcode: string;
  country: string;
}

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm font-normal";
const label = "text-xs font-semibold text-gray-600 grid gap-1.5";

// Academy admin → Account Settings. A changed email is not saved until the person has entered the code emailed to the new address.
export default function AccountSettingsForm({ slug, initial }: { slug: string; initial: AccountInitial }) {
  const [state, formAction, pending] = useActionState(
    safeAction(updateAccountSettings.bind(null, slug), "Something went wrong saving your details. Nothing was changed — please try again."),
    undefined
  );
  const [v, setV] = useState(initial);
  const set = (k: keyof AccountInitial) => (e: React.ChangeEvent<HTMLInputElement>) => setV((p) => ({ ...p, [k]: e.target.value }));

  // Email change: `verifiedEmail` is the address the proof is for; editing the field afterwards drops it.
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [proof, setProof] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const typed = v.email.trim().toLowerCase();
  const changed = typed !== initial.email.trim().toLowerCase();
  const verified = changed && !!proof && verifiedEmail === typed;

  async function sendCode() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await sendEmailChangeCode(slug, v.email);
      if (r.ok) {
        setCodeSent(true);
        setCode("");
        setMsg({ ok: true, text: `We've emailed a 6-digit code to ${v.email.trim()}. It works for 15 minutes.` });
      } else setMsg({ ok: false, text: r.error || "We couldn't send the code. Please try again." });
    } catch {
      setMsg({ ok: false, text: "The connection dropped. Please try again." });
    }
    setBusy(false);
  }
  async function checkCode() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await verifyEmailChangeCode(slug, v.email, code);
      if (r.ok && r.proof) {
        setProof(r.proof);
        setVerifiedEmail(typed);
        setMsg({ ok: true, text: "Email verified. Save your changes to use it." });
      } else setMsg({ ok: false, text: r.error || "That code isn't right." });
    } catch {
      setMsg({ ok: false, text: "The connection dropped. Please try again." });
    }
    setBusy(false);
  }

  const blocked = changed && !verified;

  return (
    <form action={formAction} className="app-card p-6 max-w-lg grid gap-4" data-testid="account-form">
      <label className={label}>
        Company name <span className="font-normal text-gray-500">(optional)</span>
        <input name="companyName" value={v.companyName} onChange={set("companyName")} className={input} maxLength={120} autoComplete="organization" data-testid="account-company" />
      </label>
      <label className={label}>
        Academy admin name
        <input name="adminName" value={v.adminName} onChange={set("adminName")} className={input} required maxLength={100} data-testid="account-admin-name" />
      </label>
      <label className={label}>
        Academy name
        <input name="academyName" value={v.academyName} onChange={set("academyName")} className={input} required maxLength={120} data-testid="account-academy-name" />
      </label>

      <div className={label} data-testid="account-email-block">
        <label className="grid gap-1.5">
          Email address (you sign in with this)
          <input name="email" type="email" value={v.email} onChange={set("email")} className={input} required autoComplete="email" data-testid="account-email" />
        </label>
        {changed && !verified && (
          <div className="grid gap-2 font-normal">
            <p className="text-gray-500 leading-relaxed">To change your email we first need to confirm the new address. We&apos;ll email it a 6-digit code.</p>
            <div>
              <button type="button" onClick={sendCode} disabled={busy || !v.email.trim()} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold" data-testid="account-send-code">
                {codeSent ? "Send a new code" : "Send verification code"}
              </button>
            </div>
            {codeSent && (
              <div className="flex gap-2 flex-wrap items-center">
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="6-digit code"
                  aria-label="Verification code"
                  className={`${input} w-40 tracking-widest`}
                  data-testid="account-code-input"
                />
                <button type="button" onClick={checkCode} disabled={busy || code.length !== 6} className="app-btn-primary rounded-md px-4 py-2 text-sm font-semibold" data-testid="account-verify-code">
                  Verify
                </button>
              </div>
            )}
          </div>
        )}
        {verified && <p className="text-emerald-600 font-semibold" data-testid="account-email-verified">✓ New email verified</p>}
        {msg && (
          <p className={msg.ok ? "text-gray-600 font-normal" : "text-red-600 font-normal"} data-testid="account-email-msg">
            {msg.text}
          </p>
        )}
        {verified && <input type="hidden" name="emailProof" value={proof} />}
      </div>

      <label className={label}>
        Telephone number
        <input name="phone" type="tel" value={v.phone} onChange={set("phone")} className={input} required minLength={7} maxLength={40} autoComplete="tel" data-testid="account-phone" />
      </label>
      <fieldset className="grid gap-3 border-0 p-0 m-0" data-testid="account-address">
        <legend className={`${label} p-0 mb-1`}>Address</legend>
        <input name="addressLine1" value={v.line1} onChange={set("line1")} className={input} required maxLength={120} placeholder="Address line 1" aria-label="Address line 1" autoComplete="address-line1" />
        <input name="addressLine2" value={v.line2} onChange={set("line2")} className={input} maxLength={120} placeholder="Address line 2 (optional)" aria-label="Address line 2 (optional)" autoComplete="address-line2" />
        <div className="grid grid-cols-2 gap-3">
          <input name="addressTown" value={v.town} onChange={set("town")} className={input} required maxLength={80} placeholder="Town or city" aria-label="Town or city" autoComplete="address-level2" />
          <input name="addressPostcode" value={v.postcode} onChange={set("postcode")} className={input} required maxLength={12} placeholder="Postcode" aria-label="Postcode" autoComplete="postal-code" />
        </div>
        <input name="addressCountry" value={v.country} onChange={set("country")} className={input} required maxLength={60} placeholder="Country" aria-label="Country" autoComplete="country-name" />
      </fieldset>

      {state?.error && <p className="text-sm text-red-600" role="alert" data-testid="account-error">{state.error}</p>}
      {state?.success && <p className="text-sm text-emerald-600" role="status" data-testid="account-success">{state.success}</p>}
      <div>
        <button type="submit" disabled={pending || blocked} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold disabled:opacity-50" data-testid="account-save">
          {pending ? "Saving…" : "Save Changes"}
        </button>
        {blocked && <span className="ml-3 text-xs text-gray-500">Verify the new email to save.</span>}
      </div>
    </form>
  );
}
