"use client";

import { useActionState } from "react";
import { changeCodeEmail } from "@/lib/actions/superAdminCodeEmail";

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm font-normal";
const label = "text-xs font-semibold text-gray-600 grid gap-1.5";

// Platform Settings -> where the sign-in code is emailed. Needs the current password.
export default function SuperAdminCodeEmailForm({ current }: { current: string }) {
  const [state, formAction, pending] = useActionState(changeCodeEmail, undefined);
  return (
    <form action={formAction} className="app-card p-6 max-w-xl grid gap-4" data-testid="sa-code-email-form">
      <div>
        <h2 className="text-lg font-bold text-gray-900">Sign-in code email</h2>
        <p className="text-sm text-gray-500">
          After your password, a 6-digit code is emailed to <strong data-testid="sa-code-email-current">{state?.ok ? state.to : current}</strong>. Change the inbox here: you confirm your current password, and both the new and the old address are emailed about the change.
        </p>
      </div>
      <label className={label}>
        New email address
        <input name="email" type="email" required className={input} data-testid="sa-code-email-new" />
      </label>
      <label className={label}>
        Current password
        <input name="currentPassword" type="password" required autoComplete="current-password" className={input} data-testid="sa-code-email-password" />
      </label>
      {state?.error && <p role="alert" className="text-sm text-red-600" data-testid="sa-code-email-error">{state.error}</p>}
      {state?.ok && <p className="text-sm text-emerald-700" data-testid="sa-code-email-done">Saved. Sign-in codes now go to {state.to}.</p>}
      <div>
        <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold" data-testid="sa-code-email-save">
          {pending ? "Saving…" : "Save email address"}
        </button>
      </div>
    </form>
  );
}
