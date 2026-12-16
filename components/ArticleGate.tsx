"use client";

import Link from "next/link";
import { useActionState } from "react";
import { confirmReaderRegistration, requestReaderCode, type GateState } from "@/lib/actions/articleReaders";

const field = "w-full rounded-md border border-gray-300 px-3 py-2.5 text-[15px] text-gray-900 bg-white";

/** The registration box shown instead of the full article. Step 1 asks for name and email; step 2 asks for the emailed code. */
export default function ArticleGate({ slug }: { slug: string }) {
  const [s1, ask, asking] = useActionState<GateState | undefined, FormData>(requestReaderCode, undefined);
  const [s2, confirm, confirming] = useActionState<GateState | undefined, FormData>(confirmReaderRegistration, undefined);
  const codeStep = s1?.step === "code" || s2?.step === "code";
  const email = s2?.email || s1?.email || "";

  return (
    <div className="article-gate" data-testid="article-gate" id="register">
      <h2>Register to read the full article</h2>
      <p>It is free. Add your name and email and we will send you a code to confirm it. Then every article on this page opens for you, on this browser.</p>
      {!codeStep ? (
        <form action={ask} className="gate-form" data-testid="gate-form">
          <input type="hidden" name="article" value={slug} />
          <label>Your name<input name="name" autoComplete="name" maxLength={80} className={field} data-testid="gate-name" /></label>
          <label>Work email<input name="email" type="email" required autoComplete="email" defaultValue={s1?.email} className={field} data-testid="gate-email" /></label>
          <label className="gate-check"><input type="checkbox" name="privacy" required data-testid="gate-privacy" /> <span>I have read the <Link href="/privacy" target="_blank">privacy notice</Link>.</span></label>
          <label className="gate-check"><input type="checkbox" name="marketing" data-testid="gate-marketing" /> <span>Optional: send me the monthly SkillAcademies.ai newsletter with new articles.</span></label>
          {s1?.error && <p role="alert" className="gate-error" data-testid="gate-error">{s1.error}</p>}
          <button type="submit" disabled={asking} data-testid="gate-send">{asking ? "Sending…" : "Email me a code"}</button>
          <p className="gate-note">Already registered? Enter the same email and we will send a new code. Your name is only needed the first time.</p>
        </form>
      ) : (
        <form action={confirm} className="gate-form" data-testid="gate-code-form">
          <input type="hidden" name="article" value={slug} />
          <input type="hidden" name="email" value={email} />
          <p className="gate-info" data-testid="gate-info">{s2?.info || s1?.info || "Enter the code we emailed to"} <strong>{email}</strong></p>
          <label>6-digit code<input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required className={field} data-testid="gate-code" /></label>
          {s2?.error && <p role="alert" className="gate-error" data-testid="gate-error">{s2.error}</p>}
          <button type="submit" disabled={confirming} data-testid="gate-confirm">{confirming ? "Checking…" : "Read the full article"}</button>
        </form>
      )}
    </div>
  );
}
