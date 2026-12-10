"use client";

import { useActionState, useState } from "react";
import { changeSuperAdminPassword, sendPasswordChangeCode } from "@/lib/actions/superAdminPassword";
import { MIN_SA_PASSWORD } from "@/lib/superAdminPassword";

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm font-normal";
const label = "text-xs font-semibold text-gray-600 grid gap-1.5";

// Platform Settings → Change password. Needs the current password and the 6-digit code emailed to the owner.
export default function SuperAdminPasswordForm() {
  const [state, formAction, pending] = useActionState(changeSuperAdminPassword, undefined);
  const [current, setCurrent] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendCode() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await sendPasswordChangeCode(current);
      if (r.ok && r.challengeId) {
        setChallengeId(r.challengeId);
        setSentTo(r.sentTo || "");
        setMsg({ ok: true, text: `We've emailed a 6-digit code to ${r.sentTo}. It works for 10 minutes.` });
      } else setMsg({ ok: false, text: r.error || "We couldn't send the code. Please try again." });
    } catch {
      setMsg({ ok: false, text: "The connection dropped. Please try again." });
    }
    setBusy(false);
  }

  if (state?.ok) {
    return (
      <div className="app-card p-6 max-w-xl" data-testid="sa-pw-done">
        <h2 className="text-lg font-bold text-gray-900 mb-1">Change password</h2>
        <p className="text-sm text-emerald-700">Your password has been changed. Every other signed-in session has been signed out, and a notice was emailed to you.</p>
      </div>
    );
  }
  const error = state?.error;

  return (
    <form action={formAction} className="app-card p-6 max-w-xl grid gap-4" data-testid="sa-pw-form">
      <div>
        <h2 className="text-lg font-bold text-gray-900">Change password</h2>
        <p className="text-sm text-gray-500">To change it you confirm your current password and enter a 6-digit code emailed to you.</p>
      </div>
      <label className={label}>
        Current password
        <input name="currentPassword" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} required autoComplete="current-password" data-testid="sa-pw-current" />
      </label>
      <div className="grid gap-2">
        <div>
          <button type="button" onClick={sendCode} disabled={busy || !current} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold" data-testid="sa-pw-send">
            {challengeId ? "Send a new code" : "Email me a verification code"}
          </button>
        </div>
        {msg && <p className={msg.ok ? "text-sm text-gray-600" : "text-sm text-red-600"} data-testid="sa-pw-msg">{msg.text}</p>}
      </div>
      {challengeId && (
        <>
          <input type="hidden" name="challengeId" value={challengeId} />
          <label className={label}>
            6-digit code {sentTo && <span className="font-normal text-gray-500">(sent to {sentTo})</span>}
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required className={`${input} w-44 text-center tracking-[0.3em]`} data-testid="sa-pw-code" />
          </label>
          <label className={label}>
            New password <span className="font-normal text-gray-500">(at least {MIN_SA_PASSWORD} characters, with a letter and a number)</span>
            <input name="newPassword" type="password" required minLength={MIN_SA_PASSWORD} autoComplete="new-password" className={input} data-testid="sa-pw-new" />
          </label>
          <label className={label}>
            Confirm new password
            <input name="confirmPassword" type="password" required minLength={MIN_SA_PASSWORD} autoComplete="new-password" className={input} data-testid="sa-pw-confirm" />
          </label>
          {error && <p role="alert" className="text-sm text-red-600" data-testid="sa-pw-error">{error}</p>}
          <div>
            <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold" data-testid="sa-pw-save">
              {pending ? "Changing…" : "Change password"}
            </button>
          </div>
        </>
      )}
      {/* The current password input above is part of this form, so it is sent with the final step and checked again at the moment of change. */}
    </form>
  );
}
