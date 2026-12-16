"use client";

import Link from "next/link";
import { useActionState } from "react";
import { subscribeNewsletter, type SignupState } from "@/lib/actions/newsletter";

/** The newsletter subscribe box. `source` records where they signed up (for the Super Admin list only). */
export default function NewsletterSignup({ source, compact = false }: { source: string; compact?: boolean }) {
  const [state, action, pending] = useActionState<SignupState | undefined, FormData>(subscribeNewsletter, undefined);
  return (
    <div className={`newsletter-box${compact ? " newsletter-compact" : ""}`} data-testid="newsletter-box">
      <h2>Get the newsletter</h2>
      <p>Once a month we email our latest Insights articles on training and learning, with a short summary of each. Free, and you can unsubscribe from any email.</p>
      {state?.done ? (
        <p className="newsletter-done" role="status" data-testid="newsletter-done">Thank you. We have emailed you a link to confirm your subscription. Nothing is sent until you click it.</p>
      ) : (
        <form action={action} className="newsletter-form" data-testid="newsletter-form">
          <input type="hidden" name="source" value={source} />
          {/* Humans never see or fill this: it catches automated form fillers. */}
          <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", height: 0, overflow: "hidden" }}>
            <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
          </div>
          {!compact && <label>Your name (optional)<input name="name" autoComplete="name" maxLength={80} data-testid="newsletter-name" /></label>}
          <label>Email<input name="email" type="email" required autoComplete="email" data-testid="newsletter-email" /></label>
          {state?.error && <p role="alert" className="gate-error" data-testid="newsletter-error">{state.error}</p>}
          <button type="submit" disabled={pending} data-testid="newsletter-submit">{pending ? "Sending…" : "Subscribe"}</button>
          <p className="gate-note">We will email you to confirm. See our <Link href="/privacy">privacy notice</Link>.</p>
        </form>
      )}
    </div>
  );
}
