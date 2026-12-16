"use client";

import { useActionState } from "react";
import Link from "next/link";
import type { PortalState } from "@/lib/actions/accountPortal";

type Action = (prev: PortalState, fd: FormData) => Promise<PortalState>;

const inputStyle = { background: "#ffffff", border: "1px solid rgba(23,32,58,0.2)", borderRadius: 2, padding: "12px 14px", color: "#12183a", fontSize: 14, width: "100%" } as const;
const labelStyle = { display: "grid", gap: 6, fontSize: 13, color: "rgba(23,32,58,0.8)" } as const;

function Messages({ state }: { state: PortalState }) {
  return (
    <>
      {state?.error && <p role="alert" data-testid="account-error" style={{ color: "#b42318", fontSize: 13.5 }}>{state.error}</p>}
      {state?.info && <p data-testid="account-info" style={{ color: "#7ee0a1", fontSize: 13.5 }}>{state.info}</p>}
    </>
  );
}

export function AccountLoginForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} style={{ display: "grid", gap: 16 }}>
      <label style={labelStyle}>Email<input name="email" type="email" required autoComplete="username" defaultValue={state?.email ?? ""} style={inputStyle} data-testid="account-email" /></label>
      <label style={labelStyle}>Password<input name="password" type="password" required autoComplete="current-password" style={inputStyle} data-testid="account-password" /></label>
      <Messages state={state} />
      <button type="submit" className="btn-primary" disabled={pending} data-testid="account-login-submit">{pending ? "Signing in…" : "Sign in →"}</button>
      <Link href="/account/forgot" style={{ color: "#254a9e", fontSize: 13 }}>Forgot your password?</Link>
    </form>
  );
}

export function AccountForgotForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} style={{ display: "grid", gap: 16 }}>
      <label style={labelStyle}>Account email<input name="email" type="email" required style={inputStyle} data-testid="forgot-email" /></label>
      <Messages state={state} />
      <button type="submit" className="btn-primary" disabled={pending} data-testid="forgot-submit">{pending ? "Sending…" : "Email me a link →"}</button>
    </form>
  );
}

export function AccountResetForm({ action, token }: { action: Action; token: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} style={{ display: "grid", gap: 16 }}>
      <input type="hidden" name="token" value={token} />
      <label style={labelStyle}>New password<input name="password" type="password" minLength={8} required autoComplete="new-password" style={inputStyle} data-testid="reset-password" /></label>
      <label style={labelStyle}>Repeat it<input name="confirmPassword" type="password" minLength={8} required autoComplete="new-password" style={inputStyle} data-testid="reset-confirm" /></label>
      <Messages state={state} />
      <button type="submit" className="btn-primary" disabled={pending} data-testid="reset-submit">{pending ? "Saving…" : "Save new password →"}</button>
    </form>
  );
}

export interface PlanChoice { key: string; name: string; price: string; blurb: string }
export interface TemplateChoice { key: string; name: string }
