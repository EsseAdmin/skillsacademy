// Insights series: "Skills development: what the research says" (five parts). Same rules as lib/siteArticles.ts, plus:
//  - Every figure below was read on the source page named in the article's `sources` (opened in December 2026). Anything a page did not state is
//    left out. Where a figure is quoted by a source from an older survey, the article says so.
//  - Wording is our own summary, not the source's. The few names of researchers are as printed by the source.
//  - Part 5 is our own reading of the sources and says so.
import type { ArticleDraft } from "@/lib/siteArticles";

const SERIES = "Skills development: what the research says";

const WEF_PRESS = { label: "World Economic Forum, Future of Jobs Report 2025: press release (January 2025)", url: "https://www.weforum.org/press/2025/01/future-of-jobs-report-2025-78-million-new-job-opportunities-by-2030-but-urgent-upskilling-needed-to-prepare-workforces/" };
const WEF_SKILLS = { label: "World Economic Forum, Future of Jobs Report 2025, chapter 3: Skills outlook", url: "https://www.weforum.org/publications/the-future-of-jobs-report-2025/3-skills-outlook" };
const MIT_PAGE = { label: "MIT Sloan, Workforce development in the age of AI (published 1 October 2025)", url: "https://mitsloan.mit.edu/ideas-made-to-matter/download-workforce-development-age-ai" };
const MIT_PDF = { label: "MIT Sloan, Workforce Intelligence: AI and the Future of Work (PDF compilation, 2025)", url: "https://mitsloan.mit.edu/sites/default/files/2025-09/MIT%20Sloan%20-%20Workforce%20Intelligence-digital.pdf" };
const SU_WORKERS = { label: "Stanford HAI, What Workers Really Want from Artificial Intelligence (7 July 2025)", url: "https://hai.stanford.edu/news/what-workers-really-want-from-artificial-intelligence" };
const SU_PROJECT = { label: "Stanford Digital Economy Lab, AI Education and Training (research project)", url: "https://digitaleconomy.stanford.edu/project/ai-education-and-training" };
const SU_INDEX = { label: "Stanford HAI, The 2026 AI Index Report, chapter on education", url: "https://hai.stanford.edu/ai-index/2026-ai-index-report/education" };
const GOV_EMPLOYER = { label: "GOV.UK, Growth and Skills Levy: employer factsheet (updated 25 November 2026)", url: "https://www.gov.uk/government/publications/resources-for-promoting-the-growth-and-skills-levy/growth-and-skills-levy-accessible-version-of-employer-factsheet" };
const GOV_REFORMS = { label: "GOV.UK, Growth and Skills Levy: reforms factsheet (updated 25 November 2026)", url: "https://www.gov.uk/government/publications/resources-for-promoting-apprenticeships-and-skills/growth-and-skills-levy-accessible-version-of-gsl-reforms-factsheet" };
const GOV_UNITS = { label: "GOV.UK, Apprenticeship units: toolkit (updated 25 November 2026)", url: "https://www.gov.uk/government/publications/resources-for-promoting-the-growth-and-skills-levy/apprenticeship-units-accessible-version-of-toolkit" };
const CIPD_2023 = { label: "CIPD, Learning at work 2023 (survey of 1,108 learning professionals, published 27 June 2023)", url: "https://www.cipd.org/en/knowledge/reports/learning-at-work/" };
const ESS_2024 = { label: "UK Government, Employer Skills Survey 2024 (UK report)", url: "https://assets.publishing.service.gov.uk/media/6a1eef8d050971fbebf3bd92/Employer_Skills_Survey_2024_UK_report.pdf" };

export const SERIES_ARTICLES: ArticleDraft[] = [
  {
    slug: "skills-development-global-trends-to-2030",
    audience: "Global trends",
    series: { name: SERIES, part: 1, of: 5 },
    title: "Skills development worldwide: what employers expect by 2030",
    subtitle: "The World Economic Forum's Future of Jobs Report 2025 asked employers how skills will change. Here is what it found, and what it means for an organisation that has to train people with limited time.",
    excerpt: "Employers expect about 39% of workers' core skills to change by 2030. What is changing, who will be trained, and who is at risk of being left out.",
    published: "2026-12-16",
    sources: [WEF_PRESS, WEF_SKILLS],
    body: `Every few years a large global report asks employers what is changing in the skills they need. The World Economic Forum's **Future of Jobs Report 2025** looks ahead to 2030. It is not a forecast from a single expert. It is a picture of what employers themselves say they expect, which makes it a useful starting point for anyone planning training.

## How much is changing

Employers expect 39% of workers' core skills to change by 2030, according to the report's [skills outlook](https://www.weforum.org/publications/the-future-of-jobs-report-2025/3-skills-outlook). That is down from 44% in the 2023 edition, so the pace of change is not accelerating on that measure. But it is still well over a third of what people need to know and do, changing within a few years.

## Which skills matter most

The report separates the skills that employers consider core today from those growing fastest:

- **Most cited core skill:** analytical thinking, named by seven in ten companies.
- **Next in line:** resilience, flexibility and agility; leadership and social influence; creative thinking; and motivation and self-awareness.
- **Fastest-growing:** AI and big data, networks and cybersecurity, and technological literacy.

Two things stand out. Human skills such as analytical thinking, resilience and leadership remain at the top of the list, even in a report dominated by technology. And the fastest-growing skills are technical ones that many organisations do not yet teach in a structured way.

## Training is rising, but not for everyone

The report finds that half of the workforce has completed training, up from 41% in 2023. The more telling figures are in its projection of what each 100 workers will need by 2030:

- **41** need no significant training.
- **29** will be upskilled in their current role.
- **19** will be reskilled and moved into new roles.
- **11** need training but are unlikely to receive it.

In other words, 59 in every 100 workers need some upskilling or reskilling, and about one in five of those is on course to be missed. In the report's [press release](https://www.weforum.org/press/2025/01/future-of-jobs-report-2025-78-million-new-job-opportunities-by-2030-but-urgent-upskilling-needed-to-prepare-workforces/), 77% of employers say they plan to upskill their workforce, and 63% cite the skills gap as a main barrier to transforming their business.

## What this means for a smaller organisation

This is our reading rather than the report's. Much of the change the report describes happens inside existing jobs: of the 59 workers in every 100 who need training, 29 will be upskilled in their current role and 19 will be reskilled into new ones. That is mostly short, practical learning delivered alongside the day job, not a long programme or a new qualification.

It also suggests where the gap opens. Organisations with a learning team can keep up. Smaller ones, which have the same need and fewer people to meet it, are the most likely to be among the 11 in 100 who are missed. The practical response is to make it cheap and quick to create and update short modules, so that training can follow the change in the work.

## Limits to keep in mind

This is a survey of employers' expectations, so it tells you what they think will happen, not what will. It is global and covers many industries, so the figures are a guide to direction, not a benchmark for any single organisation. The report is published by the World Economic Forum, and other bodies may measure skills differently.

This is part 1 of a five-part series. Part 2 looks at what MIT's research says about preparing people for AI.`,
  },
  {
    slug: "mit-research-preparing-your-workforce-for-ai",
    audience: "MIT research",
    series: { name: SERIES, part: 2, of: 5 },
    title: "What MIT research says about preparing your workforce for AI",
    subtitle: "A 2025 collection from MIT Sloan on workforce development in the age of AI: human capabilities, skills inference and why you cannot leave learning to junior staff.",
    excerpt: "MIT Sloan's 2025 workforce collection points to human capabilities, skills that are inferred rather than assumed, and the risk of relying on juniors to teach AI.",
    published: "2026-12-16",
    sources: [
      MIT_PAGE,
      MIT_PDF,
      { label: "The surveys of 2022 mentioned in the collection (MIT CISR and SHRM) are as reported by MIT Sloan, not read in the original." },
    ],
    body: `In October 2025, MIT Sloan published Workforce Intelligence: AI and the Future of Work, a compilation of articles from its researchers on how organisations can develop skills as AI changes jobs. It is not a single study. It brings together several pieces of research and some practical examples, which is why it is useful: it shows where independent lines of work point in the same direction.

## Human capabilities still count

Researchers Loaiza and Rigobon analysed nearly 19,000 tasks from the US government's O*NET occupational database. They looked at five groups of human capability, which they call EPOCH, and found that all five were associated with employment growth. The largest effect came from the capability they call hope, and the second largest from opinion.

The point for training is that technical skills are not the whole picture. Human capabilities appear alongside employment growth, and they are also among the hardest things to teach with a slide deck.

## People want training, and it affects who stays

The collection cites two surveys from 2022, which are older but still telling:

- Executives, in an MIT CISR survey, estimated that 38% of their workers would need fundamental retraining or replacement within three years.
- In a SHRM survey, 55% of employees said they need more training, and 76% said they would be more likely to stay with a company that offers continuous learning.

Both are 2022 figures reported by MIT Sloan, so treat them as indicators rather than current benchmarks. What they say together is that the demand for training is not coming only from employers. Employees ask for it, and it is linked to whether they stay.

## Infer skills; don't assume them

One of the practical examples is Johnson & Johnson, which used AI-based skills inference across 4,000 technologists, measured against a list of 41 future-ready skills. After the first round, use of its development ecosystem rose by 20%, and by March 2024, 90% of those technologists had accessed the learning platform. Nick van der Meulen, quoted in the collection, put it in three words: skills are dynamic.

The lesson that carries over to smaller organisations is simple: base training on what people can actually do and need to learn, not on job titles. You do not need AI to start. A short quiz at the end of each module is a cheap, direct way to find out what people already know.

## Do not rely on juniors to teach AI

A paper by Kate Kellogg and colleagues interviewed 78 junior consultants after a field experiment using GPT-4. It argues that junior staff are not a reliable source of generative AI expertise for their senior colleagues. In other words, the idea that younger staff will pick it up and show everyone else does not hold up as a plan.

The collection's recommendations fit together: define what success with AI looks like and build the data infrastructure to support it; involve workers early; use skills inference for planning; move from career ladders to a "latticework" of roles; and design systems, not only training.

## What this means in practice

This is our reading, not MIT's. If you manage training, three things follow. First, include the human skills (judgement, communication, handling ambiguity) in your plans, not only tool training. Second, measure learning in a way that is quick and regular, so you know what people know. Third, make AI learning part of an organised programme with a start, a path and a check, instead of leaving it to whoever is most keen.

## Limits to keep in mind

The collection is a set of articles, not a controlled trial. Several of its examples come from large organisations, and the 2022 surveys predate much of the recent change. We have not read the original papers, only MIT Sloan's account of them.

This is part 2 of a five-part series. Part 3 turns to Stanford.`,
  },
  {
    slug: "stanford-research-ai-workers-and-learning",
    audience: "Stanford research",
    series: { name: SERIES, part: 3, of: 5 },
    title: "What Stanford research says about AI, workers and learning",
    subtitle: "Stanford's study of 1,500 workers, its AI Index 2026 on students' use of AI, and a new research project on AI education and training.",
    excerpt: "What do workers want from AI at work, how are students using it, and what is Stanford researching on AI education and training?",
    published: "2026-12-16",
    sources: [SU_WORKERS, SU_INDEX, SU_PROJECT],
    body: `Stanford publishes research on AI from several directions: workers' views, student use of AI, and the design of training. Three pieces, from the Stanford Institute for Human-Centered AI (HAI) and the Stanford Digital Economy Lab, give a useful picture of how people actually feel about learning and working with AI.

## What workers want from AI

In July 2025, Stanford HAI described a study by researchers at HAI and the Digital Economy Lab, including Erik Brynjolfsson and Diyi Yang. It surveyed 1,500 workers across 104 occupations and interviewed 52 AI experts. The main findings:

- **Trust is the main concern.** 45% doubted the accuracy and reliability of AI, 23% feared job loss and 16% worried about a lack of human oversight.
- **Workers want time back.** 69.4% welcomed automation that frees time for higher-value work. 46.6% valued less repetitive work, and 46.6% valued better quality.
- **They want to stay involved.** 45.2% wanted an equal partnership with AI, and 35.6% wanted human oversight at critical points.

The study also looked at how skills may shift, using US labour statistics rather than the survey. It suggests that data analysis and process monitoring may lose value, while prioritising and organising work, training and teaching, and effective communication may grow in importance.

## How students are using AI

The Stanford HAI AI Index 2026 has a chapter on education. From its chart captions: university students' use of generative AI to support their studies rose in all 15 countries between 2023 and 2025. In 2025 the US and the UK were lowest, at 67%, and Indonesia was highest at 95%. Mexico saw the biggest rise, from 33% to 83%.

For anyone running training, our reading is that many of the people arriving in your organisation have probably already got used to working with AI tools while they learn, and that will shape what they expect learning to feel like.

## Research on how to teach it

The Stanford Digital Economy Lab, whose research team includes Susan Athey, Diyi Yang and Erik Brynjolfsson, is running a project called AI Education and Training. It is a research programme, not a finished report, so it has no results yet. Its stated aim is to help workers, students and organisations do well alongside AI while limiting over-reliance and unequal access. The outputs it lists include evidence-based curricula and tools, an updated version of the O*NET task taxonomy, experiments on AI literacy and human-AI collaboration, and a "workgym" to try out collaborative AI agents in realistic work settings.

## What this means in practice

This is our reading, not Stanford's. The worker study suggests that training on AI should deal with trust as much as with technique. If most worries are about accuracy and oversight, then the useful lessons include how to check an AI answer, when to escalate, and who is accountable. Scenario-based modules with a short quiz are a natural fit: they let people practise judgement without risk.

The skills outlook also points to teaching and communication as growing in value. Those are the skills that managers and experienced staff use when they pass on knowledge. Giving them time and a simple way to turn what they know into short modules is a practical way to build that.

## Limits to keep in mind

The worker study reports shares of workers' responses, not a measure of what works in training. The AI Index figures here come from chart captions in a chapter we did not read in full. The Digital Economy Lab project has not yet published findings. These are signals, not conclusions.

This is part 3 of a five-part series. Part 4 looks at what is changing in England.`,
  },
  {
    slug: "england-growth-and-skills-levy-what-employers-need-to-know",
    audience: "UK policy",
    series: { name: SERIES, part: 4, of: 5 },
    title: "Skills policy in England: what the Growth and Skills Levy changes mean for employers",
    subtitle: "From 1 August 2026, apprenticeship funding in England changed and short courses called apprenticeship units arrived. A plain summary of the changes, and what the UK data says about workplace learning.",
    excerpt: "Higher employer contributions, shorter funding windows and new short courses: a plain summary of England's Growth and Skills Levy changes and the wider UK picture.",
    published: "2026-12-16",
    sources: [GOV_EMPLOYER, GOV_REFORMS, GOV_UNITS, ESS_2024, CIPD_2023],
    body: `If you employ people in England, the way government funds apprenticeships and short courses changed in 2026. This article summarises what the official factsheets say. It applies to **England only**, it is not advice, and funding rules change, so check GOV.UK and your training provider before you decide anything.

## What changed from 1 August 2026

The government describes the Growth and Skills Levy as a reform of apprenticeships to prioritise young people and better meet employers' needs, backed by £1 billion of additional investment. The main changes, from its [reforms factsheet](https://www.gov.uk/government/publications/resources-for-promoting-apprenticeships-and-skills/growth-and-skills-levy-accessible-version-of-gsl-reforms-factsheet), were:

- **Employer contribution for apprentices aged 25 and over** rises from 5% to 25% for new starts once levy funds run out, so government funds 75%. Existing apprentices keep the 95% rate.
- **The 10% government top-up** on monthly levy contributions stops.
- **Levy funds expire sooner.** For new funds, the expiry period falls from 24 months to 12. Funds in accounts before August 2026 keep the 24-month expiry.
- **Funding is withdrawn from 16 apprenticeship standards** for new starts from September 2026, though employers can still fund them privately.
- **New hiring support.** A £2,000 apprenticeship hiring payment for employers who do not pay the levy starts from 1 October 2026, with the earliest payments from January 2027. Other payments listed include £1,000 for apprentices aged 16 to 18 and a £3,000 Youth Jobs Grant for some 18 to 24 year olds.

## Apprenticeship units: short courses

The most relevant change for people who run workplace training is a new type of short course. According to the [toolkit](https://www.gov.uk/government/publications/resources-for-promoting-the-growth-and-skills-levy/apprenticeship-units-accessible-version-of-toolkit), apprenticeship units are short, flexible courses for existing employees aged 19 and over in critical skills areas. They run for 30 to 140 delivery hours over one to 16 weeks and are built from the knowledge and skills in existing apprenticeship standards.

Funding depends on the employer:

- Employers who do not pay the levy, typically smaller ones, get units fully funded.
- Levy-paying employers get learners aged 19 to 24 fully funded. For those aged 25 and over, they can use levy funds and, once those run out, the co-investment rate applies.

Ten units were available at first: three on AI leadership, plus battery manufacturing, electric vehicle charging point installation and maintenance, electrical fitting and assembly, mechanical fitting and assembly, permanent modular building assembly, solar PV installation and maintenance, and mechanised welding. Maximum funding per unit ranges from £750 for each AI leadership unit to £3,200 for permanent modular building assembly, and delivery is initially limited to a targeted group of providers. The toolkit says the first selection reflects evidence and advice from Skills England.

## The wider UK picture

Funded programmes are only part of workplace learning. Much compliance, induction and role training is paid for by employers directly. Two UK data points help to put that in context:

- The government's Employer Skills Survey 2024 found that 59% of employers had funded or arranged training in the previous 12 months, and that spend per employee fell to £1,700 from £1,960 in 2022.
- CIPD's Learning at Work 2023 survey of 1,108 learning professionals found that 29% named addressing the skills gap as their number one priority. Only 39% believed employees are given time away from their role for learning, and 51% believed people managers encourage participation.

The CIPD figures are from 2023. A 2026 CIPD survey was launched in May 2026, but we have not found its results, so we do not cite them.

## What this means in practice

This is our reading, not the government's. Three points follow for an employer:

1. **Check what you could claim.** If you are a smaller employer in England who does not pay the levy, short funded units may be available, but only in the listed areas and through approved providers.
2. **Plan for the rest yourself.** Much day-to-day training sits outside funded programmes. That makes it worth building in a way that is quick to create and easy to update, because you are paying for the time.
3. **Give people time.** The CIPD figure on time away from the role is a reminder that provision alone does not produce learning.

## Limits to keep in mind

Policy in this area changes often. The factsheets we read were updated on 25 November 2026 and apply to England, and say nothing about Scotland, Wales or Northern Ireland. They also contain a couple of small inconsistencies, so confirm any detail that matters to you with GOV.UK or your provider.

This is part 4 of a five-part series. Part 5 pulls the practices together.`,
  },
  {
    slug: "skills-development-seven-practices-from-the-research",
    audience: "Best practice",
    series: { name: SERIES, part: 5, of: 5 },
    title: "Seven practices that keep appearing in the skills research",
    subtitle: "Across the World Economic Forum, MIT, Stanford, CIPD and UK policy sources, the same themes recur. Our reading of what they add up to for anyone running training.",
    excerpt: "Seven practices that recur across the global and UK sources in this series, and how to start on each without a large budget.",
    published: "2026-12-16",
    sources: [WEF_PRESS, WEF_SKILLS, MIT_PAGE, MIT_PDF, SU_WORKERS, GOV_UNITS, CIPD_2023, ESS_2024],
    body: `The first four parts of this series looked at different sources. This final part is **our own reading** of what they add up to. It is not a finding from any one of them, and each practice below is tied back to the source it comes from so that you can judge for yourself.

## 1. Start from tasks and skills, not job titles

MIT's workforce collection describes skills as dynamic and shows an example of working out what skills people actually have, rather than assuming them from role names. The World Economic Forum finds that most workers who need training will be upskilled within their current role, not moved to a new one.

**How to start:** list the five to eight things a person in a role must be able to do, and check each one with a short quiz rather than assuming.

## 2. Teach human skills alongside tools

Analytical thinking is the most cited core skill in the World Economic Forum report, followed by resilience, flexibility and leadership. MIT's analysis found all five human capability groups it studied were associated with employment growth. Stanford's skills outlook suggests that teaching and communication may grow in value.

**How to start:** build short scenario modules where a learner has to make a judgement and see the consequences, not only follow steps.

## 3. Give people time, and say it is expected

CIPD's 2023 survey found that only 39% of learning professionals believed employees are given time away from their role for learning. An MIT-reported SHRM survey from 2022 found 76% of employees would be more likely to stay with a company that offers continuous learning.

**How to start:** agree a small, protected amount of time per month, and make it visible to managers.

## 4. Make learning short and flexible

England's new apprenticeship units are built as short courses of 30 to 140 hours. The Employer Skills Survey shows training spend per employee falling. Taken together, our reading is that short, targeted learning is the practical option.

**How to start:** one idea per module, with a goal you can state in a sentence.

## 5. Involve workers and deal with trust

Stanford's study found that trust in AI accuracy was the largest concern among workers, and that most wanted either an equal partnership with AI or human oversight at critical points. MIT's collection recommends engaging workers early in decisions about AI.

**How to start:** ask a few people in the role what they would find useful, and teach how to check an AI answer, not just how to produce one.

## 6. Do not rely on juniors to teach seniors

The MIT-reported paper on 78 junior consultants argues that junior staff are not a dependable source of generative AI expertise for more senior colleagues.

**How to start:** put AI learning in an organised programme open to everyone, instead of leaving it to whoever is keenest.

## 7. Measure what happens

The Johnson & Johnson example in MIT's collection tracked use of its development platform, which rose by 20% after the first round. The World Economic Forum tracks the share of workers completing training, up from 41% to 50% between 2023 and 2025.

**How to start:** track completion and quiz results for each module, then change the modules that most people struggle with. If most people get the same question wrong, fix the module, not the people.

## Where a platform helps

None of these seven practices needs a particular tool. They do need a way to create short modules quickly, keep them up to date, add quizzes, and see who has completed what. That is the job SkillAcademies.ai is built for: you describe the academy you want, AI builds a first version, and you edit, brand and publish it, with a free trial on your first academy. As with every article in this series, we would rather you check it against your own list of needs. It does not yet offer single sign-on or LTI, and it holds no formal security certifications.

## Limits to keep in mind

The sources differ in method and age. The World Economic Forum figures are employers' expectations, the MIT pieces are a compilation, the Stanford worker study is a survey of responses, and the UK sources describe policy and a 2023 survey. None of them measures whether these seven practices cause better results, so treat them as well-supported themes to test in your own organisation.

This is part 5 of a five-part series.`,
  },
];
