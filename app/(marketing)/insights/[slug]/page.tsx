import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ArticleArt from "@/components/ArticleArt";
import ArticleBody from "@/components/ArticleBody";
import ArticleGate from "@/components/ArticleGate";
import NewsletterSignup from "@/components/NewsletterSignup";
import { currentReader } from "@/lib/articleReaders";
import { forgetReader } from "@/lib/actions/articleReaders";
import { SITE_ARTICLES, articleBySlug, formatPublished, readingMinutes, seriesParts } from "@/lib/siteArticles";

export function generateStaticParams() {
  return SITE_ARTICLES.map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const a = articleBySlug(slug);
  if (!a) return {};
  return {
    title: `${a.title} | SkillAcademies.ai`,
    description: a.summary,
    openGraph: { title: a.title, description: a.summary, type: "article", publishedTime: a.published },
  };
}

export default async function InsightArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const a = articleBySlug(slug);
  if (!a) notFound();
  // Only registered readers get the full text. Everyone else gets the summary, key points and sources, and the full text is not in the page at all.
  const reader = await currentReader();
  // Facts about the article for search engines. Everything here comes from the article file, never from a visitor.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: a.title,
    description: a.summary,
    datePublished: a.published,
    isAccessibleForFree: false,
    hasPart: { "@type": "WebPageElement", isAccessibleForFree: false, cssSelector: ".article-body" },
    ...(a.series ? { isPartOf: { "@type": "CreativeWorkSeries", name: a.series.name }, position: a.series.part } : {}),
    publisher: { "@type": "Organization", name: "SkillAcademies.ai" },
  };
  return (
    <section className="insights-band">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <article className="article-wrap" data-testid="article-page">
        <Link href="/insights" className="article-back">← All insights</Link>
        <p className="insight-meta" data-testid="article-meta">{formatPublished(a.published)} · {a.audience}{a.series ? ` · Part ${a.series.part} of ${a.series.of}` : ""} · {readingMinutes(a)} min read</p>
        <h1>{a.title}</h1>
        <p className="article-sub">{a.subtitle}</p>
        <div className="article-art"><ArticleArt slug={a.slug} /></div>
        <p className="article-summary" data-testid="article-summary">{a.summary}</p>
        <div className="article-takeaways" data-testid="article-takeaways">
          <h2>Key points</h2>
          <ul>{a.takeaways.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
        {reader ? (
          <>
            <div className="article-reader-bar" data-testid="article-reader-bar">
              <span>Registered as {reader.name}.</span>
              <form action={forgetReader}><input type="hidden" name="article" value={a.slug} /><button type="submit" data-testid="reader-signout">Not you? Sign out</button></form>
            </div>
            <ArticleBody body={a.body} />
          </>
        ) : (
          <ArticleGate slug={a.slug} />
        )}
        {a.series && (
          <aside className="article-series" aria-label="Series" data-testid="article-series">
            <h2>{a.series.name}</h2>
            <ol>
              {seriesParts(a).map((p) => (
                <li key={p.slug}>{p.slug === a.slug ? <strong>{p.title}</strong> : <Link href={`/insights/${p.slug}`}>{p.title}</Link>}</li>
              ))}
            </ol>
          </aside>
        )}
        <div className="article-sources" data-testid="article-sources">
          <h2>Sources</h2>
          <ul>
            {a.sources.map((s) => (
              <li key={s.label}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a> : s.label}</li>
            ))}
          </ul>
        </div>
        <NewsletterSignup source={`Article: ${a.slug}`} />
        <div className="article-cta">
          <h2>See what a first version looks like</h2>
          <p>Describe the academy you need and SkillAcademies.ai builds a first version you can edit and brand. There is a free trial on your first academy.</p>
          <Link href="/signup">Create your academy</Link>
        </div>
      </article>
    </section>
  );
}
