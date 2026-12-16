"use client";

import { useActionState } from "react";
import Link from "next/link";
import { findAcademyAndRedirect } from "@/lib/actions/auth";

export default function FindAcademyPage() {
  const [state, formAction, pending] = useActionState(findAcademyAndRedirect, undefined);

  return (
    <section style={{ paddingTop: 160, minHeight: "100vh", display: "flex", justifyContent: "center" }}>
      <div className="solution-box" style={{ maxWidth: 440, width: "100%" }}>
        <h3>Log in to your academy</h3>
        <p style={{ fontSize: 13.5, color: "rgba(23,32,58,0.7)", marginTop: -8, marginBottom: 24 }}>
          Enter your academy&apos;s web address to continue to its login page.
        </p>
        <form action={formAction} style={{ display: "grid", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "rgba(23,32,58,0.66)", fontSize: 14 }}>skillsacademy.ai/a/</span>
            <input
              name="slug"
              placeholder="your-academy"
              style={{
                flex: 1,
                background: "#ffffff",
                border: "1px solid rgba(23,32,58,0.2)",
                borderRadius: 2,
                padding: "12px 14px",
                color: "#12183a",
                fontSize: 14,
              }}
            />
          </div>
          {state?.error && <p style={{ color: "#b42318", fontSize: 13.5 }}>{state.error}</p>}
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? "Looking up your academy…" : "Continue →"}
          </button>
        </form>
        <p style={{ fontSize: 13, color: "rgba(23,32,58,0.62)", marginTop: 20 }}>
          Try the demo academies: <code>brightwave</code>, <code>riverside</code>, or <code>northgate</code>.
        </p>
        <p style={{ fontSize: 13, marginTop: 24 }} data-testid="account-signin-link">
          Run more than one academy? <Link href="/account/login" style={{ color: "#254a9e" }}>Sign in to your account →</Link>
        </p>
        <p style={{ fontSize: 13, marginTop: 8 }}>
          Don&apos;t have an academy yet?{" "}
          <Link href="/signup" style={{ color: "#254a9e" }}>
            Create one free →
          </Link>
        </p>
      </div>
    </section>
  );
}
