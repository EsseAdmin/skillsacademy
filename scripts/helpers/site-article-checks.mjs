// Checks of the FULL article text. Used by article-readers-e2e.mjs once it has registered (these words are not in the page for anyone else).
export const LAUNCH = [
  "your-training-isnt-failing-your-delivery-is",
  "training-staff-and-volunteers-when-nobody-is-full-time-trainer",
  "mandatory-training-people-remember-guide-for-public-bodies",
];
export const SERIES = [
  "skills-development-global-trends-to-2030",
  "mit-research-preparing-your-workforce-for-ai",
  "stanford-research-ai-workers-and-learning",
  "england-growth-and-skills-levy-what-employers-need-to-know",
  "skills-development-seven-practices-from-the-research",
];
export const SLUGS = [...LAUNCH, ...SERIES];
// A sentence from the opening of each article's full text. Not in the summary, key points or anywhere else on the public page.
export const BODY_PHRASES = [
  "Most businesses don't have a training problem",
  "the person who writes the training is rarely a trainer",
  "Public bodies carry a heavy training load",
  "Every few years a large global report asks employers",
  "MIT Sloan published Workforce Intelligence",
  "Stanford publishes research on AI from several directions",
  "the way government funds apprenticeships and short courses changed in 2026",
  "The first four parts of this series looked at different sources",
];
export const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

export async function fullArticleChecks(get, check) {
  for (const [i, slug] of LAUNCH.entries()) {
    const r = await get("/insights/" + slug);
    const t = text(r.html);
    check(`article ${i + 1} (registered) shows the full text, sources and a link to sign up`, r.status === 200 && /data-testid="article-body"/.test(r.html) && /data-testid="article-sources"/.test(r.html) && /href="\/signup"/.test(r.html) && /Employer Skills Survey 2024/.test(t) && t.includes(BODY_PHRASES[i]));
    check(`article ${i + 1} has real headings, lists and no raw markup`, /<h2>/.test(r.html) && /<(ul|ol)>/.test(r.html) && !/\*\*|^## /.test(t) && !/\[[^\]]+\]\(https?:/.test(t));
    check(`article ${i + 1} links its sources to the original reports`, r.html.includes("assets.publishing.service.gov.uk") && r.html.includes("learningandwork.org.uk"));
  }
  const a3 = text((await get("/insights/" + LAUNCH[2])).html);
  check("the public-bodies article says plainly what is not offered yet", /does not yet offer single sign-on or LTI/.test(a3) && /do not currently hold formal security certifications/.test(a3));
  const joined = (await Promise.all(SLUGS.map(async (s) => text((await get("/insights/" + s)).html)))).join(" ");
  check("no article claims customers, testimonials or our own statistics", !/our customers|trusted by|testimonial|case study|\d+ ?% of our/i.test(joined));
  for (const [i, slug] of SERIES.entries()) {
    const r = await get("/insights/" + slug);
    const t = text(r.html);
    check(`series part ${i + 1} (registered) has its full text and its limits section`, t.includes(BODY_PHRASES[3 + i]) && /Limits to keep in mind/.test(t));
    check(`series part ${i + 1} links its primary sources`, (r.html.match(/https:\/\/(www\.)?(weforum|mitsloan|hai\.stanford|digitaleconomy\.stanford|gov|cipd|assets\.publishing)/g) || []).length >= 2);
  }
  const p1 = text((await get("/insights/" + SERIES[0])).html);
  const p4 = text((await get("/insights/" + SERIES[3])).html);
  check("part 1 has the verified World Economic Forum figures", /39% of workers' core skills/.test(p1) && /77% of employers/.test(p1) && /63% cite/.test(p1));
  check("part 4 says it applies to England only and is not advice", /England only/.test(p4) && /not advice/.test(p4));
  check("part 5 says it is our own reading", /our own reading/.test(text((await get("/insights/" + SERIES[4])).html)));
}
