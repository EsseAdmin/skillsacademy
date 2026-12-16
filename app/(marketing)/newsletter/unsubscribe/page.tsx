import type { Metadata } from "next";
import Link from "next/link";
import { unsubscribeNewsletter } from "@/lib/actions/newsletter";

export const metadata: Metadata = { title: "Unsubscribe | SkillAcademies.ai", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ s?: string; t?: string; done?: string; bad?: string }> }) {
  const { s, t, done, bad } = await searchParams;
  return (
    <section className="insights-band">
      <div className="insights-inner newsletter-page" data-testid="newsletter-unsubscribe">
        <h1>{done ? "You are unsubscribed" : "Unsubscribe from the newsletter"}</h1>
        {done ? (
          <p className="insights-lead" data-testid="newsletter-unsubscribed">You will not get any more newsletters from us. You can <Link href="/newsletter">subscribe again</Link> at any time.</p>
        ) : bad || !s || !t ? (
          <p className="insights-lead">This link is not valid. Use the unsubscribe link in the newsletter email, or write to us and we will remove you.</p>
        ) : (
          <form action={unsubscribeNewsletter}>
            <input type="hidden" name="s" value={s} />
            <input type="hidden" name="t" value={t} />
            <p className="insights-lead">Press the button to stop the monthly newsletter.</p>
            <button type="submit" data-testid="newsletter-unsubscribe-button">Unsubscribe me</button>
          </form>
        )}
      </div>
    </section>
  );
}
