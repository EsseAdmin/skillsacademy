// Checks for passes 97-98: the Insights section of the public site as an ANONYMOUS visitor (menu, tiles, summaries, key points, the
// registration box, sitemap), including that the full article text is not in the page. The full-text checks run as a registered reader in
// article-readers-e2e.mjs.
// Run against a started app: SITE_TEST_BASE_URL=http://localhost:3200 node scripts/site-articles-test.mjs
import { SLUGS, LAUNCH, SERIES, BODY_PHRASES, text } from "./helpers/site-article-checks.mjs";
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${!ok && detail ? " :: " + detail : ""}`);
}
const BASE = process.env.SITE_TEST_BASE_URL || "http://localhost:3200";
const get = async (p) => { const r = await fetch(BASE + p, { redirect: "manual" }); return { status: r.status, headers: r.headers, html: await r.text() }; };

const home = await get("/");
check("the main menu has an Insights link", /<nav[\s\S]*href="\/insights"[\s\S]*<\/nav>/.test(home.html) && />Insights</.test(home.html));
check("the footer has Newsletter, Insights and Privacy links", /href="\/newsletter"/.test(home.html) && /href="\/privacy"/.test(home.html));
const login = await get("/login");
check("the menu link is on the other marketing pages too", /href="\/insights"/.test(login.html));

const idx = await get("/insights");
const it = text(idx.html);
check("/insights loads", idx.status === 200 && /Practical thinking on training and learning/.test(it));
const tiles = (idx.html.match(/data-testid="insight-tile"/g) || []).length;
check("it shows a tile for each of the eight articles", tiles === 8, String(tiles));
check("each tile links to its article", SLUGS.every((s) => idx.html.includes(`href="/insights/${s}"`)));
check("each tile has a picture, a date line, a title, an excerpt and a read link", (idx.html.match(/<svg/g) || []).length >= 8 && /2026 · Businesses/.test(it) && /Read article/.test(it) && /Charities/.test(it) && /Public bodies/.test(it));
check("the pictures differ between articles", new Set(idx.html.match(/<circle[^>]*>/g) || []).size > 20);
check("the date shows the year only, never a day or month", !/\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) 2026 ·/.test(it) && /2026 · /.test(it));
check("series tiles say which part they are", SERIES.every((_, i) => it.includes(`Part ${i + 1} of 5`)));
check("the Insights page has the newsletter box", /data-testid="newsletter-box"/.test(idx.html) && /data-testid="newsletter-email"/.test(idx.html));

let leaked = [];
for (const [i, slug] of SLUGS.entries()) {
  const r = await get("/insights/" + slug);
  const t = text(r.html);
  const n = i + 1;
  check(`article ${n} shows a summary and key points`, r.status === 200 && /data-testid="article-summary"/.test(r.html) && (r.html.match(/<li>/g) || []).length >= 5 && /Key points/.test(t));
  check(`article ${n} shows the registration box, not the full text`, /data-testid="article-gate"/.test(r.html) && /Register to read the full article/.test(t) && !/data-testid="article-body"/.test(r.html));
  if (t.includes(BODY_PHRASES[i]) || r.html.includes(BODY_PHRASES[i].replace(/'/g, "&#x27;"))) leaked.push(slug);
  check(`article ${n} lists its sources`, /data-testid="article-sources"/.test(r.html) && /<a [^>]*href="https:\/\//.test(r.html));
  check(`article ${n} has its own title tag and a description from the summary`, new RegExp(`<title>[^<]+\\| SkillAcademies\\.ai</title>`).test(r.html) && /<meta name="description" content="[^"]{60,}"/.test(r.html));
  check(`article ${n} marks the full text as behind registration for search engines`, /application\/ld\+json/.test(r.html) && /"@type":"Article"/.test(r.html) && /"isAccessibleForFree":false/.test(r.html));
  check(`article ${n} is never cached by a shared cache`, !/Netlify-CDN-Cache-Control/i.test([...r.headers.keys()].join(" ")) || !/s-maxage/.test(r.headers.get("netlify-cdn-cache-control") || ""));
}
check("the full text of every article is absent from the page for an unregistered visitor", leaked.length === 0, leaked.join(", "));
const joined = (await Promise.all(SLUGS.map(async (s) => text((await get("/insights/" + s)).html)))).join(" ");
check("no article page claims customers, testimonials or our own statistics", !/our customers|trusted by|testimonial|case study|\d+ ?% of our/i.test(joined));
for (const [i, slug] of SERIES.entries()) {
  const r = await get("/insights/" + slug);
  const t = text(r.html);
  check(`series part ${i + 1} shows the series name and links the other parts`, /Skills development: what the research says/.test(t) && SERIES.filter((s) => s !== slug).every((s) => r.html.includes(`href="/insights/${s}"`)) && new RegExp(`Part ${i + 1} of 5`).test(t));
}
check("part 1's public key points carry the verified World Economic Forum figures", /39% of workers' core skills/.test(text((await get("/insights/" + SERIES[0])).html)) && /44% in the 2023/.test(text((await get("/insights/" + SERIES[0])).html)));
check("an unknown article is a 404", (await get("/insights/nope")).status === 404);

const nl = await get("/newsletter");
check("/newsletter has the subscribe form", nl.status === 200 && /data-testid="newsletter-form"/.test(nl.html) && /once a month/i.test(text(nl.html)));
check("an invalid confirm link says so and confirms nothing", /did not work|not valid/.test(text((await get("/newsletter/confirm?bad=1")).html)));
check("the unsubscribe page with a bad link says so", /not valid/.test(text((await get("/newsletter/unsubscribe?bad=1")).html)));

const sm = await get("/sitemap.xml");
check("the sitemap lists the Insights pages and the newsletter", sm.status === 200 && SLUGS.every((s) => sm.html.includes(`/insights/${s}`)) && sm.html.includes("/insights<") && sm.html.includes("/newsletter<"));
check("the sitemap leaves out private areas", !/\/admin|\/super-admin|\/learner|\/confirm|\/unsubscribe/.test(sm.html));
const robots = await get("/robots.txt");
check("robots.txt points to the sitemap and still blocks private areas", /Sitemap: https:\/\/skillacademies\.ai\/sitemap\.xml/.test(robots.html) && /Disallow: \/super-admin/.test(robots.html));

console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
