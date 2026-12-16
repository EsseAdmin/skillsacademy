import type { Metadata } from "next";
import Link from "next/link";
import NewsletterSignup from "@/components/NewsletterSignup";

export const metadata: Metadata = {
  title: "Newsletter | SkillAcademies.ai",
  description: "A monthly email with our latest articles on training, learning and skills development. Free, with one-click unsubscribe.",
};

export default function NewsletterPage() {
  return (
    <section className="insights-band">
      <div className="insights-inner newsletter-page">
        <div className="section-tag">Newsletter</div>
        <h1>The SkillAcademies.ai newsletter</h1>
        <p className="insights-lead">
          One email a month with the articles we have published on <Link href="/insights">Insights</Link>: a short summary of each and a link to read more. We only write to people who have confirmed their address, and every email has a one-click unsubscribe.
        </p>
        <NewsletterSignup source="Newsletter page" />
      </div>
    </section>
  );
}
