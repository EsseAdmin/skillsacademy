// Public summaries and key points for each Insights article. Everyone can read these; the full text needs a free reader registration.
// Same rule as the articles: only figures that appear, with their source, in the article itself.

export interface ArticleSummary {
  /** About 60 words. */
  summary: string;
  /** Four or five short points. */
  takeaways: string[];
}

export const ARTICLE_SUMMARIES: Record<string, ArticleSummary> = {
  "your-training-isnt-failing-your-delivery-is": {
    summary:
      "Most businesses already have the content for onboarding and compliance training. What they lack is a reliable way to get it to the right people, in the right order, and to know that it landed. This article shows why slide decks and PDFs fall short and sets out a practical way to turn them into a path people finish.",
    takeaways: [
      "UK employer training is under pressure: 59% of employers funded or arranged training in the Employer Skills Survey 2024, and spend per employee fell to £1,700.",
      "Folders of files fail in four ways: no order, no check, no visibility and no refresh.",
      "Short modules, a clear order, a quiz for each module and visible progress turn files into a path.",
      "Start with one training area and test it with two or three real people before roll-out.",
      "Judge any platform by how fast you get a first version out, whether it carries your branding and what it cannot do yet.",
    ],
  },
  "training-staff-and-volunteers-when-nobody-is-full-time-trainer": {
    summary:
      "In most charities the person writing the training is a services manager or volunteer coordinator who has taken it on. This article covers the specific pressures charities face and offers a simple structure for induction, safeguarding and role training that staff and volunteers finish, with a note on where AI helps and where it cannot.",
    takeaways: [
      "Charities train many audiences, often at short notice, with high turnover and little spare capacity.",
      "A signed form shows someone was given a policy, not that they understood it.",
      "A simple structure works: welcome, core safeguards, role-specific modules, a quiz for confidence and a refresher.",
      "Keep modules to a few minutes, use your own examples and offer the languages your volunteers use.",
      "AI can draft a first version quickly, but someone who knows your service must review it, especially safeguarding content.",
    ],
  },
  "mandatory-training-people-remember-guide-for-public-bodies": {
    summary:
      "Public bodies carry a heavy load of statutory and mandatory training, often delivered as a briefing, a presentation and a signed sheet. This article explains why a completion record is not the same as learning, sets out four principles for better mandatory training and lists the questions worth asking any supplier before you buy.",
    takeaways: [
      "A completion record shows who was given the training. A short quiz also shows where understanding is thin.",
      "Make modules short and specific, test understanding rather than attendance, keep one updatable version and let evidence come from the learning itself.",
      "Ask a supplier what it does today, what evidence it has for security and which certifications it holds, if any.",
      "Check single sign-on, SCORM and LTI needs, accessibility and how you take your content with you if you leave.",
      "Start with one topic and a small pilot rather than moving every course at once.",
    ],
  },
  "skills-development-global-trends-to-2030": {
    summary:
      "The World Economic Forum's Future of Jobs Report 2025 asked employers how skills will change by 2030. This first part of the series sets out what they expect: how much will change, which skills matter most, how many workers will be trained and how many are at risk of being left out. It then draws out what this means for a smaller organisation.",
    takeaways: [
      "Employers expect 39% of workers' core skills to change by 2030, down from 44% in the 2023 edition.",
      "Analytical thinking is the most cited core skill, named by seven in ten companies.",
      "The share of workers completing training is up to 50%, from 41% in 2023.",
      "Per 100 workers, employers expect 41 to need no significant training, 29 to be upskilled in role, 19 to be reskilled and 11 to need training but be unlikely to receive it.",
      "77% of employers plan to upskill their workforce, and 63% cite the skills gap as a barrier.",
    ],
  },
  "mit-research-preparing-your-workforce-for-ai": {
    summary:
      "MIT Sloan Management Review's 2025 collection on workforce intelligence looks at how organisations can prepare people for AI. This part of the series draws out three themes: human capabilities still count, skills should be inferred rather than assumed, and organisations should not rely on junior staff to teach AI to everyone else. It ends with what to do in practice.",
    takeaways: [
      "MIT researchers analysed about 19,000 tasks and found human-centred capabilities all associated with employment growth.",
      "People want training and it affects who stays: in a SHRM survey reported by MIT, 76% said continuous learning would make them more likely to stay.",
      "Johnson & Johnson inferred skills for 4,000 technologists and saw use of its development platform rise by 20%.",
      "A paper on 78 junior consultants argues juniors are not a dependable source of AI expertise for senior colleagues.",
      "Some figures are from 2022 surveys reported by MIT, so treat them as context rather than current data.",
    ],
  },
  "stanford-research-ai-workers-and-learning": {
    summary:
      "Stanford's Institute for Human-Centered AI and Digital Economy Lab surveyed 1,500 workers across 104 occupations about what they want from AI at work. This part of the series sets those findings beside the AI Index on how students are using AI, and notes what Stanford is researching on AI education and training.",
    takeaways: [
      "Trust is the main concern: 45% of workers doubted the accuracy and reliability of AI, 23% feared job loss and 16% worried about a lack of human oversight.",
      "69.4% welcomed automation that frees time for higher-value work.",
      "45.2% wanted an equal partnership with AI, and 35.6% wanted human oversight at critical points.",
      "The AI Index 2026 shows students' use of generative AI up in all 15 countries studied.",
      "Stanford's AI education and training project had no published results when we checked.",
    ],
  },
  "england-growth-and-skills-levy-what-employers-need-to-know": {
    summary:
      "England's apprenticeship funding changed from 1 August 2026. This part of the series gives a plain summary of what employers need to know: higher employer contributions, shorter funding windows, new short apprenticeship units and hiring payments, plus the wider UK picture from government and CIPD surveys. It applies to England only and is not advice.",
    takeaways: [
      "From 1 August 2026 the employer contribution for apprentices aged 25 and over rises from 5% to 25% for new starts once levy funds run out.",
      "The 10% government top-up on monthly levy contributions stops, and new levy funds expire after 12 months instead of 24.",
      "Funding is withdrawn from 16 apprenticeship standards for new starts from September 2026.",
      "Apprenticeship units are short courses of 30 to 140 hours, and a £2,000 hiring payment starts from 1 October 2026 for employers who do not pay the levy.",
      "Only 39% of learning professionals in the CIPD 2023 survey believed employees are given time away from their role for learning.",
    ],
  },
  "skills-development-seven-practices-from-the-research": {
    summary:
      "This final part of the series pulls the earlier sources together into seven practices that recur across the global and UK evidence, each tied to a source and each with a way to start without a large budget. It is our own reading of the sources, not a finding from any of them, and it says where a platform helps and where it does not.",
    takeaways: [
      "Start from tasks and skills, not job titles.",
      "Teach human skills alongside tools, and give people time, saying that it is expected.",
      "Make learning short and flexible, and involve workers early to deal with trust.",
      "Do not rely on junior staff to teach AI; use an organised programme open to everyone.",
      "Measure what happens: track completion and quiz results, and fix modules that most people struggle with.",
    ],
  },
};
