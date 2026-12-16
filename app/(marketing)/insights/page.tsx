import type { Metadata } from "next";
import Link from "next/link";
import NewsletterSignup from "@/components/NewsletterSignup";
import ArticleArt from "@/components/ArticleArt";
import { SITE_ARTICLES, formatPublished } from "@/lib/siteArticles";

export const metadata: Metadata = {
  title: "Insights | SkillAcademies.ai",
  description: "Practical articles on training and learning for businesses, charities and public bodies: onboarding, volunteer training, mandatory training and choosing a learning platform.",
};

export default function InsightsPage() {
  // Newest first; the parts of a series stay together, in order, after the single articles of the same date.
  const articles = [...SITE_ARTICLES].sort((a, b) => b.published.localeCompare(a.published) || (a.series ? 1 : 0) - (b.series ? 1 : 0) || (a.series?.part ?? 0) - (b.series?.part ?? 0));
  return (
    <section className="insights-band">
      <div className="insights-inner">
        <div className="section-tag">Insights</div>
        <h1>Practical thinking on training and learning</h1>
        <p className="insights-lead">
          Articles for the people who run training in businesses, charities and public bodies: what is going wrong, what good looks like, and what the latest global and UK research says about skills development.
        </p>
        <div className="insight-grid" data-testid="insights-index">
          {articles.map((a) => (
            <Link key={a.slug} href={`/insights/${a.slug}`} className="insight-tile" data-testid="insight-tile">
              <div className="insight-art"><ArticleArt slug={a.slug} /></div>
              <div className="insight-tile-body">
                <p className="insight-meta">{formatPublished(a.published)} · {a.audience}{a.series ? ` · Part ${a.series.part} of ${a.series.of}` : ""}</p>
                <h2>{a.title}</h2>
                <p className="insight-excerpt">{a.excerpt}</p>
                <span className="insight-read">Read article<span aria-hidden="true">→</span></span>
              </div>
            </Link>
          ))}
        </div>
        <NewsletterSignup source="Insights page" />
      </div>
    </section>
  );
}
