import type { Metadata } from "next";
import Link from "next/link";
import { confirmNewsletter } from "@/lib/actions/newsletter";

export const metadata: Metadata = { title: "Confirm your subscription | SkillAcademies.ai", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// The link in the confirmation email opens this page; the subscription is only confirmed when the button is pressed, so an email scanner that
// opens links cannot confirm for someone.
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ s?: string; t?: string; done?: string; bad?: string }> }) {
  const { s, t, done, bad } = await searchParams;
  return (
    <section className="insights-band">
      <div className="insights-inner newsletter-page" data-testid="newsletter-confirm">
        <h1>{done ? "You are subscribed" : bad ? "That link did not work" : "Confirm your subscription"}</h1>
        {done ? (
          <p className="insights-lead" data-testid="newsletter-confirmed">Thank you. You will get the newsletter about once a month. Every email has an unsubscribe link. <Link href="/insights">Read the latest articles</Link>.</p>
        ) : bad || !s || !t ? (
          <p className="insights-lead">The link is not valid, or you have already unsubscribed. You can <Link href="/newsletter">subscribe again</Link> and we will send a new link.</p>
        ) : (
          <form action={confirmNewsletter}>
            <input type="hidden" name="s" value={s} />
            <input type="hidden" name="t" value={t} />
            <p className="insights-lead">Press the button to start the monthly SkillAcademies.ai newsletter.</p>
            <button type="submit" data-testid="newsletter-confirm-button">Confirm my subscription</button>
          </form>
        )}
      </div>
    </section>
  );
}
