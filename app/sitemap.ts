import type { MetadataRoute } from "next";
import { currentOrigin } from "@/lib/requestOrigin";
import { SITE_ARTICLES } from "@/lib/siteArticles";
import { COMPARISONS } from "@/lib/comparisons";

// The public pages a search engine should know about (never the admin, learner or Super Admin areas: robots.txt keeps those out).
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await currentOrigin();
  const fixed = ["/", "/insights", "/newsletter", "/compare", "/roadmap", "/signup", "/terms", "/privacy"];
  return [
    ...fixed.map((p) => ({ url: origin + p })),
    ...COMPARISONS.map((c) => ({ url: `${origin}/compare/${c.slug}` })),
    ...SITE_ARTICLES.map((a) => ({ url: `${origin}/insights/${a.slug}`, lastModified: a.published })),
  ];
}
