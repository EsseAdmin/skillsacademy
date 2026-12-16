"use client";

import { useActionState } from "react";
import type { ResendMineState } from "@/lib/actions/emailVerification";
import { logout } from "@/lib/actions/auth";
import { getT, type Lang } from "@/lib/i18n";

// Shown to a learner who registered themselves and has not yet clicked the link we emailed: what to do, a "send a new link"
// button, and a way to sign out (for someone who typed the wrong address and wants to start again).
export default function VerifyNeededPanel({
  action,
  lang,
  email,
  loginHref,
}: {
  action: (prev: ResendMineState) => Promise<ResendMineState>;
  lang: Lang;
  email: string;
  loginHref: string;
}) {
  const t = getT(lang);
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <div data-testid="verify-needed">
      <h1 className="text-2xl font-bold text-gray-900 mb-3">{t("verify_need_title")}</h1>
      <p className="text-sm text-gray-700 mb-3" data-testid="verify-needed-intro">{t("verify_need_intro", { email })}</p>
      <p className="text-sm text-gray-500 mb-6">{t("verify_need_hint")}</p>
      {state?.error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 mb-4" data-testid="verify-needed-error">{state.error}</div>}
      {state?.message && <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 mb-4" data-testid="verify-needed-msg">{state.message}</div>}
      <form action={formAction} className="mb-4">
        <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold" data-testid="verify-needed-resend">
          {pending ? t("forgot_busy") : t("verify_need_resend")}
        </button>
      </form>
      <form action={logout}>
        <input type="hidden" name="redirectTo" value={loginHref} />
        <button type="submit" className="app-link text-sm font-medium" data-testid="verify-needed-signout">{t("verify_need_signout")}</button>
      </form>
    </div>
  );
}
