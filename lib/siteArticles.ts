import { SERIES_ARTICLES } from "@/lib/siteArticlesSeries";
import { ARTICLE_SUMMARIES } from "@/lib/siteArticleSummaries";

// Insights: the long-form articles on the public site (/insights). They are written here, in the code, so they are fast, easy for search
// engines to read and need no database. Rules for editing this file (it is public marketing copy):
//  - Quote a figure only with its source in the article's `sources`, and only what that source says.
//  - Say only what SkillAcademies.ai really does today, including what it does not do yet. Never claim customers, results of our own,
//    testimonials or certifications we do not hold.
//  - Text uses a tiny format: "## Heading", paragraphs, "- " bullets, "1. " numbered items, **bold** and [text](https://link).

export interface ArticleSource {
  label: string;
  url?: string;
}
export interface SiteArticle {
  slug: string;
  /** A short label for the tile (who it is for, or what it covers). */
  audience: string;
  /** Set when the article is one part of a series. */
  series?: { name: string; part: number; of: number };
  title: string;
  subtitle: string;
  /** Short text for the tile and for search results (about 150 characters). */
  excerpt: string;
  /** About 60 words, public. The full text needs a free reader registration. */
  summary: string;
  /** Four or five key points, public. */
  takeaways: string[];
  /** ISO date (YYYY-MM-DD). */
  published: string;
  body: string;
  sources: ArticleSource[];
}

const ESS_2024 = { label: "UK Government, Employer Skills Survey 2024 (UK report)", url: "https://assets.publishing.service.gov.uk/media/6a1eef8d050971fbebf3bd92/Employer_Skills_Survey_2024_UK_report.pdf" };
const LW_2026 = { label: "Learning and Work Institute, Understanding employer investment in skills (2026)", url: "https://learningandwork.org.uk/wp-content/uploads/2026/09/Understanding-employer-investment-in-skills-1.pdf" };

export type ArticleDraft = Omit<SiteArticle, "summary" | "takeaways">;

const LAUNCH_ARTICLES: ArticleDraft[] = [
  {
    slug: "your-training-isnt-failing-your-delivery-is",
    audience: "Businesses",
    title: "Your training isn't failing. Your delivery is.",
    subtitle: "Why onboarding and compliance training stall in slide decks and PDFs, and a practical way to fix it without a learning team.",
    excerpt: "Onboarding and compliance training usually stalls in slide decks and PDFs. Here is a practical way to turn it into a path people finish.",
    published: "2026-12-16",
    sources: [
      ESS_2024,
      LW_2026,
      { label: "Figures by employer size are from the Employer Skills Survey 2022, as reported in the Learning and Work Institute publication above." },
    ],
    body: `Most businesses don't have a training problem. They have a delivery problem.

The content usually exists. Somewhere there is a slide deck from a previous induction, a PDF of the health and safety policy, a Word document of the procedures, and an email that says "please read before Monday". The knowledge is there. What is missing is a reliable way to get it to the right people, in the right order, and to know that it landed.

## The pressure is real

UK employers are being asked to do more with training while spending less on it. The government's Employer Skills Survey 2024 found that 59% of employers had funded or arranged training for their staff in the previous 12 months, one point lower than in 2022. Training spend per employee fell to £1,700, down from £1,960 in 2022. The Learning and Work Institute puts the longer view at 29% less invested per employee, in real terms, than in 2011.

The pattern is clearer when you look at size. In the 2022 survey, 44% of businesses with two to four employees had provided training, compared with 95% of those with 100 or more. Smaller teams don't value training less. They have less time and no dedicated learning function.

## Where slide decks and PDFs break down

A folder of files fails in predictable ways:

- **No order.** New starters can't tell what matters first, so they skim everything or nothing.
- **No check.** Reading a document is not the same as understanding it, and nobody finds out the difference until something goes wrong.
- **No visibility.** Managers can't see who has completed what, so they chase individuals by email.
- **No refresh.** When a policy changes, the old version keeps circulating in people's inboxes.

None of these is a motivation problem. They are what happens when training is a set of files rather than a path with checkpoints.

## What good looks like

The fix is not complicated, but it does need structure:

1. **Break the content into short modules.** One idea per module. If you can't state the goal in a sentence, the module is trying to do too much.
2. **Put the modules in an order.** A learning journey tells a new starter what to do on day one, in week one, and by the end of probation.
3. **End each module with a short quiz.** Five questions that test the point of the module, not trivia. The result tells you what to explain again.
4. **Make progress visible.** Managers should see completion at a glance, and learners should see how far they have got.
5. **Keep one version.** Update the module in one place and everyone sees the change.

Training that must be evidenced, such as health and safety or data protection, benefits most. A clear record of who completed what, and when, is far easier to produce from one system than from a shared drive and a spreadsheet.

## Start with what you already have

You do not need to start from a blank page. Most of the useful content already exists in the decks, PDFs and documents your team uses. A practical first project:

- Pick one training area with a clear audience, such as new-starter induction or a single compliance topic.
- List the five to eight things someone must know or do afterwards.
- Turn each into a module, using your existing files as the raw material.
- Add one short quiz per module.
- Test it with two or three real people before you roll it out.

The aim of the first version is not perfection. It is something learners can actually use, so you can improve it from real feedback.

## Where technology helps

The slow part of all this is usually the setup: structuring content, writing quizzes, applying your branding, and getting it into a learning platform. That is where AI can save the most time, provided a person still reviews the result.

This is the problem we are working on at SkillAcademies.ai. You describe the academy you need, and the AI builds a first version, with courses, modules, learning journeys, quizzes and interactive content, in your own branding. You then edit it, bring in your own PowerPoint, PDF, Word or SCORM files, and publish it, including in several languages. There is a free trial on your first academy, so you can test it against your own material before committing.

Whichever way you go, judge any platform by the same questions: how fast can you get a first version in front of learners, can it carry your own branding, can it use the content you already have, and what can't it do yet? A straight answer to the last one tells you a lot.`,
  },
  {
    slug: "training-staff-and-volunteers-when-nobody-is-full-time-trainer",
    audience: "Charities",
    title: "Training staff and volunteers when nobody's full-time job is training",
    subtitle: "How small charities can build induction, safeguarding and role training that people actually finish, without a learning and development team.",
    excerpt: "In most charities the person writing the training is not a trainer. A simple structure for induction and role training that people finish.",
    published: "2026-12-16",
    sources: [
      ESS_2024,
      LW_2026,
      { label: "Figures by employer size are from the Employer Skills Survey 2022, as reported in the Learning and Work Institute publication above." },
    ],
    body: `In a charity, the person who writes the training is rarely a trainer. They are a services manager, a volunteer coordinator or a fundraiser who has taken it on because it needs doing. They are also often training a mix of paid staff, part-time workers and volunteers who turn up on different days and for different reasons.

That combination makes training harder than it looks, and it is the reason good intentions often end up as a folder of documents.

## The challenge is specific

Charities usually face the same four pressures:

- **Many audiences.** Trustees, staff, shift volunteers and event volunteers each need different things.
- **Training that cannot wait.** Safeguarding, health and safety, data protection and the rules of your own service need to be covered before someone starts, not weeks later.
- **Turnover.** Volunteers come and go, so the same induction is repeated again and again.
- **No spare capacity.** Whoever owns training also has a day job.

The wider picture is similar. The Employer Skills Survey 2024 found that 59% of UK employers had funded or arranged training in the previous 12 months, and training spend per employee fell to £1,700 from £1,960 in 2022. In the 2022 survey, 44% of employers with two to four staff had provided training, compared with 95% of those with 100 or more, as reported by the Learning and Work Institute. Small teams, and many small charities, are doing the same job with fewer resources.

## Why "read this and sign here" isn't enough

A signed form shows that someone was given the policy. It does not show that they understood it, or that they would know what to do in a difficult moment. For safeguarding in particular, the point of training is not the paperwork. It is that a volunteer knows what to notice, who to tell and what to do next.

That is why short, interactive learning often works better than a long document. A few minutes on one scenario, followed by a handful of questions, tells you more than a signature does.

## A simple structure that works

You can cover most volunteer and staff induction with a small set of building blocks:

1. **A welcome module.** Who you are, who you help and what a good day looks like for your service.
2. **Core safeguards.** Safeguarding, confidentiality and data protection, each in its own short module with a scenario and a quiz.
3. **Role-specific modules.** What a befriender, a shop volunteer or a helpline worker actually does, step by step.
4. **A check for confidence.** A short quiz at the end of each module, and a person to talk to if something is unclear.
5. **A refresher.** Re-run the key modules on a regular schedule, and whenever your policy changes.

Put those in order and you have a learning journey: a path a new starter follows rather than a pile of files they have to sort.

## Make it useful to the person on the other end

A few small choices make training feel less like a chore:

- Keep each module to a few minutes. Volunteers often fit this in around other commitments.
- Use your own words, photos and examples. People engage when they recognise their own service.
- Offer it in the languages your volunteers and the people you support actually use.
- Say what you will do with the results. People are more willing to take a quiz when it is clearly there to help them, not catch them out.
- Where learners need certificates, for example for a qualification or a record of attendance, plan this from the start.

## Where AI can help, and where it can't

The slowest part of building training is starting. Turning a policy into modules, drafting questions and setting out a course can take days. AI is good at producing a reasonable first version quickly. It is not a substitute for your judgement. Someone who knows your service still needs to review every module, especially anything to do with safeguarding.

That is the approach behind SkillAcademies.ai. You describe the academy you want to build, the AI creates a first version with courses, modules, journeys and quizzes, and you edit it, add your own branding and bring in your own PowerPoint, PDF, Word or SCORM files. It supports several languages, and it offers a free trial on your first academy, so you can see what it makes from your own description before you decide.

Whatever you use, the principle is the same: start small, test with a few real volunteers, and improve it from what they tell you.`,
  },
  {
    slug: "mandatory-training-people-remember-guide-for-public-bodies",
    audience: "Public bodies",
    title: "Mandatory training that people actually remember: a guide for public bodies",
    subtitle: "How councils, trusts, colleges and other public bodies can make statutory and mandatory training clearer to deliver, easier to evidence and better learned, and what to ask when you buy a platform.",
    excerpt: "Evidence of completion is not the same as learning. How to make mandatory training short, testable and easy to evidence, and what to ask a supplier.",
    published: "2026-12-16",
    sources: [ESS_2024, LW_2026],
    body: `Public bodies carry a heavy training load. Staff in councils, fire and rescue services, academy trusts, colleges and arm's-length bodies all need regular statutory and mandatory training, on top of role-specific learning and induction for each new starter. Doing that well matters. It protects the public, protects staff and, when something goes wrong, it is the first thing anyone asks to see.

Yet the way much of it is delivered has barely changed: a briefing, a presentation, a signed sheet.

## Evidence is not the same as learning

A completion record answers one question: was this person given the training? It does not answer the question that matters more: do they remember it when they need it?

This is where short modules and quizzes earn their place. A few minutes of focused content followed by questions that test the point of the module give you two things at once: a record of who completed what, and a signal of where understanding is thin. If most people answer the same question wrongly, the module needs fixing, not the people.

## A realistic picture of the market

The Employer Skills Survey 2024 found that 59% of UK employers had funded or arranged training in the previous 12 months, and that training spend per employee fell to £1,700 in 2024, from £1,960 in 2022. The Learning and Work Institute reports 29% less invested per employee, in real terms, than in 2011. Public bodies are not exempt from tightening budgets. They are asked to cover the same obligations with fewer people, and many do not have a large central learning team.

## Four principles for better mandatory training

1. **Make it short and specific.** One topic per module, with a clear learning goal. Staff are more likely to finish a ten-minute module than a one-hour session.
2. **Test understanding, not attendance.** Use scenario-based questions that reflect real situations in your organisation.
3. **Make it easy to refresh.** Policies change. A single, updatable version of each module means everyone sees the same current content.
4. **Make evidence a by-product.** A clear record of who completed what, and when, should come from the learning itself, not from a separate spreadsheet.

## If you are buying a platform

Public bodies are right to ask hard questions before choosing a supplier. Some that are worth putting to any vendor:

- **What does it do today?** Ask for a demonstration with your own content, not a feature list. Ask what it cannot do yet.
- **Security and data.** Where is data held? What evidence can the supplier provide for its security practices? Ask for evidence rather than relying on a badge, and ask specifically which certifications the supplier holds today, if any.
- **Sign-in and integrations.** Do you need single sign-on, an integration with an existing system, or a specific standard such as SCORM or LTI? Check each one explicitly.
- **Accessibility.** Ask how the supplier approaches accessibility and what testing it has done.
- **Content you already have.** Can you bring in your existing PowerPoint, PDF, Word and SCORM material?
- **Cost and exit.** How is it priced as you grow, and how do you take your content with you if you leave?
- **Procurement route.** Check whether the purchase fits within your own thresholds and any framework you are required or choose to use, and take advice from your procurement team.

Any honest supplier will give you straight answers on every one of these, including where the answer is "not yet".

## Starting small

You do not need to move every course at once. A sensible first step is to choose one topic with a clear audience, such as induction for new starters or a single mandatory module, build it in a few short modules with quizzes, and pilot it with a small group. You will learn more from that than from any specification.

## Where we fit

SkillAcademies.ai is a platform for building a branded online academy. You describe what you need, and the AI builds a first version, with courses, modules, learning journeys, quizzes and assessment, which you then edit and brand. It supports certified courses, in person or self-paced, content in PowerPoint, PDF, Word and SCORM formats, and several languages, and it offers a free trial on your first academy. It does not yet offer single sign-on or LTI, and we do not currently hold formal security certifications such as Cyber Essentials or ISO 27001, so for some procurements it will not be the right fit yet. We would rather say so plainly.`,
  },
];

// The launch articles, then the research series (see lib/siteArticlesSeries.ts).
export const SITE_ARTICLES: SiteArticle[] = [...LAUNCH_ARTICLES, ...SERIES_ARTICLES].map((a) => {
  const s = ARTICLE_SUMMARIES[a.slug];
  if (!s) throw new Error(`Missing summary for article ${a.slug}`);
  return { ...a, summary: s.summary, takeaways: s.takeaways };
});

export function articleBySlug(slug: string): SiteArticle | undefined {
  return SITE_ARTICLES.find((a) => a.slug === slug);
}

/** Minutes to read, at about 200 words a minute (never less than 1). */
export function readingMinutes(a: SiteArticle): number {
  const words = (a.title + " " + a.subtitle + " " + a.body).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/** Shown on tiles and articles: the year only. */
export function formatPublished(iso: string): string {
  return iso.slice(0, 4);
}

/** The other parts of this article's series, in order (empty when it is not part of one). */
export function seriesParts(a: SiteArticle): SiteArticle[] {
  if (!a.series) return [];
  return SITE_ARTICLES.filter((x) => x.series?.name === a.series!.name).sort((x, y) => x.series!.part - y.series!.part);
}

// ---- the tiny text format ----------------------------------------------------------------------------------------------------------------

export type ArticleBlock =
  | { type: "h2"; text: string }
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] };

export function parseArticleBody(body: string): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;
  const flush = () => { if (list) { blocks.push(list); list = null; } };
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    let m: RegExpExecArray | null;
    if ((m = /^##\s+(.+)$/.exec(line))) { flush(); blocks.push({ type: "h2", text: m[1] }); }
    else if ((m = /^-\s+(.+)$/.exec(line))) { if (!list || list.type !== "ul") { flush(); list = { type: "ul", items: [] }; } list.items.push(m[1]); }
    else if ((m = /^\d+\.\s+(.+)$/.exec(line))) { if (!list || list.type !== "ol") { flush(); list = { type: "ol", items: [] }; } list.items.push(m[1]); }
    else { flush(); blocks.push({ type: "p", text: line }); }
  }
  flush();
  return blocks;
}

export type InlinePart = { kind: "text"; text: string } | { kind: "bold"; text: string } | { kind: "link"; text: string; href: string };

/** **bold** and [text](https://…) only; any other link scheme stays plain text. */
export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ kind: "text", text: text.slice(last, m.index) });
    if (m[1] !== undefined) parts.push({ kind: "bold", text: m[1] });
    else parts.push({ kind: "link", text: m[2], href: m[3] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}
