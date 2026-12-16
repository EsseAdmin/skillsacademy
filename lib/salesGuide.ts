// What the website assistant and the FAQ on the main page know. Everything about plans, prices, trial length, allowances and
// top-up packs is read live from the platform (so it can never go out of date); the rest is fixed wording about what the product
// does and does not do. The same questions and answers feed three things: the FAQ section on the page, the assistant's guide
// (so it answers only from this), and the no-AI fallback that finds the closest answers by keyword.
import { Plans, PlatformSettings } from "@/lib/queries";
import { formatGBP } from "@/lib/utils";
import { aiLimitForPlan } from "@/lib/aiUsage";
import { avatarMinutesForPlan } from "@/lib/avatarRules";
import { planHasAvatars, planHasPromotion } from "@/lib/planFeatures";
import { summariseTrials } from "@/lib/trial";
import { TopupPacks, TOPUP_LABEL, money, type TopupPack } from "@/lib/topups";
import { LANGUAGES } from "@/lib/i18n";
import { termsCompany, PLACEHOLDER } from "@/lib/terms";

export interface SalesPlan {
  key: string;
  name: string;
  price_pence: number;
  trial_days: number;
  max_learners: number | null;
  max_instructors: number | null;
  max_courses: number | null;
  features: string[];
  aiActions: number;
  avatarMinutes: number;
  hasAvatars: boolean;
  hasPromotion: boolean;
}

export interface SalesFacts {
  plans: SalesPlan[];
  packs: TopupPack[];
  trialPhrase: string; // "14-day free trial", or "" when no plan has one
  hasTrial: boolean;
  signupsOpen: boolean;
  /** Only set when the platform owner has filled in the real contact email (not the placeholder). */
  contactEmail: string | null;
}

export async function loadSalesFacts(): Promise<SalesFacts> {
  const [rows, packs, signups] = await Promise.all([Plans.all(true), TopupPacks.list(undefined, true), PlatformSettings.get("new_signups_enabled", "true")]);
  const trial = summariseTrials(rows);
  const company = termsCompany();
  const plans: SalesPlan[] = rows.map((p) => {
    let features: string[] = [];
    try { const f = JSON.parse(p.features_json); if (Array.isArray(f)) features = f.filter((x): x is string => typeof x === "string"); } catch { /* keep none */ }
    return {
      key: p.key,
      name: p.name,
      price_pence: p.price_pence,
      trial_days: p.trial_days,
      max_learners: p.max_learners,
      max_instructors: p.max_instructors,
      max_courses: p.max_courses,
      // The platform never takes learner payments (academies use their own payment page), so an old feature line saying otherwise is left out.
      features: features.filter((f) => !/checkout/i.test(f)),
      aiActions: aiLimitForPlan(p),
      avatarMinutes: planHasAvatars(p.key) ? avatarMinutesForPlan(p) : 0,
      hasAvatars: planHasAvatars(p.key),
      hasPromotion: planHasPromotion(p.key),
    };
  });
  return { plans, packs, trialPhrase: trial.hasTrial ? trial.phrase : "", hasTrial: trial.hasTrial, signupsOpen: signups !== "false", contactEmail: company.email !== PLACEHOLDER.email ? company.email : null };
}

const lim = (n: number | null, noun: string) => (n === null ? `unlimited ${noun}` : `up to ${n.toLocaleString("en-GB")} ${noun}`);

export function planLine(p: SalesPlan): string {
  const parts = [`${p.name}: ${formatGBP(p.price_pence)} a month`, lim(p.max_learners, "learners"), lim(p.max_instructors, "instructors"), lim(p.max_courses, "courses"), `${p.aiActions} AI actions a month`];
  parts.push(p.hasAvatars ? `${p.avatarMinutes} avatar minutes a month` : "no avatars");
  return parts.join(", ");
}

/** Where the assistant (and the FAQ) may send a visitor. Chosen by name; the paths are fixed here, never made up by the model. */
export const SALES_LINKS = {
  signup: { label: "Start your free trial", href: "/signup" },
  pricing: { label: "See plans and prices", href: "/#pricing" },
  terms: { label: "Terms", href: "/terms" },
  privacy: { label: "Privacy notice", href: "/privacy" },
  login: { label: "Log in", href: "/login" },
  contact: { label: "Get in touch", href: "/#contact" },
} as const;
export type SalesLinkKey = keyof typeof SALES_LINKS;
export const isSalesLinkKey = (k: unknown): k is SalesLinkKey => typeof k === "string" && Object.prototype.hasOwnProperty.call(SALES_LINKS, k);
export function salesLinks(keys: unknown, max = 3): { label: string; href: string }[] {
  const seen = new Set<SalesLinkKey>();
  const out: { label: string; href: string }[] = [];
  for (const k of Array.isArray(keys) ? keys : []) {
    if (!isSalesLinkKey(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(SALES_LINKS[k]);
    if (out.length >= max) break;
  }
  return out;
}

export interface FaqItem {
  id: string;
  q: string;
  a: string;
  /** Optional ordered process shown as numbered steps (and given to the AI in the guide). */
  steps?: string[];
  keywords: string[];
  links: SalesLinkKey[];
}

function packsText(packs: TopupPack[], kind: "ai" | "avatar"): string {
  const l = packs.filter((p) => p.kind === kind);
  return l.map((p) => `${p.quantity} ${TOPUP_LABEL[kind].many} for ${money(p.price_pence)}`).join(", ");
}

/** The process from sign-up to launch, in order. Kept in one place so the FAQ, the AI's guide and the home page agree. */
export function processSteps(f: SalesFacts): string[] {
  const names = f.plans.map((p) => p.name);
  const planList = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0] || "a plan";
  return [
    "Create an account: register your organisation with company details, a work email confirmed by a 6-digit code, a password and the Terms. You get an account number (SA-…) and one sign-in for all your academies.",
    "Create your academy: choose its language, optionally describe it to AI (it drafts the name, colours, homepage text and starter courses), pick your sector and add your logo or picture.",
    "Pick a template: choose a design that matches your brand.",
    `Choose a plan: ${planList}${f.hasTrial ? `, with a ${f.trialPhrase} on your first academy` : ""}.`,
    "Add courses and people: instructors build courses and modules (the Content agent can build them from a prompt), and admins add learners.",
    "Go live: publish the academy; learners log in or register, enrol and start learning.",
  ];
}

export function faqItems(f: SalesFacts): FaqItem[] {
  const growth = f.plans.find((p) => p.hasAvatars);
  const items: FaqItem[] = [
    {
      id: "what",
      q: "What is SkillsAcademy.ai?",
      a: "SkillsAcademy.ai lets an organisation run its own branded online training academy: you build courses from modules, enrol learners, track their progress and award certificates, on a site that carries your name and colours. You can have AI draft courses and content for you, and you stay in control of everything that is published.",
      keywords: ["what", "about", "platform", "academy", "lms", "learning management", "do you do", "overview", "product"],
      links: ["signup"],
    },
    {
      id: "who",
      q: "Who is it for?",
      a: "Businesses, charities, public-sector bodies and training providers that want to train staff, volunteers, members or customers without building a learning system from scratch. Each organisation gets its own separate academy with its own learners, branding and content.",
      keywords: ["who", "for", "business", "charity", "public sector", "company", "council", "nhs", "school", "training provider", "staff", "volunteer", "customers", "suitable", "industry"],
      links: ["signup"],
    },
    {
      id: "price",
      q: "How much does it cost?",
      a: f.plans.length
        ? `There are ${f.plans.length} monthly plans. ${f.plans.map(planLine).join(". ")}.${f.hasTrial ? ` Every plan starts with a ${f.trialPhrase} on your first academy.` : ""} Each academy is billed on its own plan.`
        : "Plans and prices are shown in the Pricing section of the home page.",
      keywords: ["price", "prices", "cost", "how much", "pricing", "plan", "plans", "monthly", "per month", "fee", "subscription", "cheap", "expensive", "tier", "tiers", "starter", "growth", "enterprise", "limits", "learners", "courses"],
      links: ["pricing", "signup"],
    },
    {
      id: "trial",
      q: f.hasTrial ? `Is there a free trial? Do I need a card?` : "Is there a free trial?",
      a: f.hasTrial
        ? `Yes: ${f.trialPhrase}. You register your organisation, create your first academy and start straight away, with no payment at that point. The free trial is for the first academy on an account; any further academy is billed on its own plan from the start. When you decide to carry on you subscribe through Stripe's secure checkout; if you subscribe during the trial, your card is saved but nothing is charged until the trial ends.`
        : "There is no free trial running at the moment. You can see the current plans in the Pricing section, and the sign-up page shows exactly what you will be asked for.",
      keywords: ["trial", "free", "try", "card", "credit card", "demo", "test", "charged", "payment details", "no obligation"],
      links: ["signup"],
    },
    {
      id: "start",
      q: "How do I get started?",
      a: f.signupsOpen ? "Register your organisation to get an account, then create your first academy under it. Most people have a first course ready the same day." : "New sign-ups are paused at the moment, so please check back soon or get in touch.",
      steps: processSteps(f),
      keywords: ["start", "begin", "get started", "sign up", "signup", "register", "create", "set up", "setup", "onboarding", "how long", "launch", "quick"],
      links: ["signup"],
    },
    {
      id: "process",
      q: "What are the steps from sign-up to launch?",
      a: "There are six steps, and you can do them in one sitting.",
      steps: processSteps(f),
      keywords: ["process", "steps", "step", "stages", "how does it work", "how it works", "workflow", "from sign up", "launch", "go live", "journey", "setup", "set up"],
      links: ["signup"],
    },
    {
      id: "accounts",
      q: "Can one organisation run several academies? What is an account?",
      a: "Yes. Your organisation registers once and gets an account with an account number (SA-…) and one sign-in. Under it you can create as many academies as you need, each with its own design, picture, language, courses, learners and plan.",
      steps: [
        "Register your organisation: this creates the account, with no academy yet.",
        "Create your first academy from the account, with the same creation steps every time, including the optional AI description, template, plan and logo or picture.",
        "Log in to any academy as the account owner and you are signed in to your account too. Choose “+ Add another academy” to open the same creation menu, AI included.",
        "Each academy is billed on its own plan. Only the first academy on an account has the free trial; later ones are billed from the start and can be published once paid.",
        "There is a limit on the number of academies per account (10 by default); get in touch if you need more.",
      ],
      keywords: ["account", "accounts", "account number", "several academies", "multiple academies", "more than one", "another academy", "add academy", "second academy", "many academies", "organisation", "group", "branches", "departments", "sub-academies", "register"],
      links: ["signup", "pricing"],
    },
    {
      id: "content",
      q: "What kinds of training content can I use?",
      a: "Courses can be self-paced, certified or instructor-led (in-person or live), and are made of modules. A module can be a written lesson, a link, a file (Word, PDF, PowerPoint and similar, up to 4MB), a video (a YouTube or Vimeo link, or a small upload), a live session (you paste your own Zoom or Teams link), a quiz, an assignment, a SCORM package (1.2 and 2004), a poll, a forum or an interactive activity such as flashcards or a story. Modules can be reused across courses, and learners earn a certificate with a public verification page when they finish a course.",
      keywords: ["content", "module", "modules", "course", "courses", "video", "powerpoint", "pdf", "word", "scorm", "quiz", "quizzes", "assignment", "live", "zoom", "teams", "interactive", "flashcards", "upload", "certificate", "certificates", "types", "format"],
      links: ["signup"],
    },
    {
      id: "ai",
      q: "How does the AI help?",
      a: `AI can draft a first set of courses and modules from a short description, improve or rebuild existing lessons, and create slide decks, Word handouts and interactive activities. Nothing is published or changed until a person approves it. Each plan includes a monthly allowance of AI actions (${f.plans.map((p) => `${p.name} ${p.aiActions}`).join(", ")}); once it is used up an academy admin can buy a top-up pack (${packsText(f.packs, "ai") || "see Billing"}) that never expires.`,
      keywords: ["ai", "artificial intelligence", "generate", "automatic", "draft", "write", "claude", "chatgpt", "agent", "actions", "credits", "allowance", "top up", "top-up", "approve"],
      links: ["pricing", "signup"],
    },
    {
      id: "avatars",
      q: "What are avatars (Digital Tutor)?",
      a: growth
        ? `On the ${f.plans.filter((p) => p.hasAvatars).map((p) => p.name).join(" and ")} plan${f.plans.filter((p) => p.hasAvatars).length > 1 ? "s" : ""} you can put a real-human AI presenter on a course or module. The presenter delivers your script as a video, and learners can talk to them live to ask questions, answered only from your course material. Learners are always told the presenter is AI-generated. Each plan includes monthly avatar minutes (${f.plans.filter((p) => p.hasAvatars).map((p) => `${p.name} ${p.avatarMinutes}`).join(", ")}); more can be bought as top-up packs (${packsText(f.packs, "avatar") || "see Billing"}) that never expire.`
        : "Avatar presenters are not part of the current plans.",
      keywords: ["avatar", "avatars", "digital tutor", "tutor", "presenter", "talking", "human", "video", "voice", "speak", "minutes", "live questions"],
      links: ["pricing"],
    },
    {
      id: "branding",
      q: "Can I use my own branding, web address and language?",
      a: `Yes. Each academy has its own name, logo text, colours, templates and public home page (with a page designer for full control), and you can connect your own web address (custom domain). Learners can use the academy in ${LANGUAGES.map((l) => l.label).join(", ")}, and AI-written content follows the academy's language.`,
      keywords: ["brand", "branding", "logo", "colours", "colors", "white label", "domain", "custom domain", "website", "language", "languages", "french", "spanish", "german", "portuguese", "translate", "design", "template"],
      links: ["pricing"],
    },
    {
      id: "learners",
      q: "How do learners join and what do they see?",
      a: "An admin can add learners (or enrol them in a course), or learners can register from your academy's public site. Learners get their own course pages with progress tracking, quizzes, certificates and, where your plan includes it, the AI presenter. Admins and instructors can email learners from the platform.",
      keywords: ["learner", "learners", "student", "students", "join", "register", "enrol", "enroll", "invite", "users", "login", "access", "email", "message"],
      links: ["signup"],
    },
    {
      id: "reports",
      q: "Can I track progress and prove completion?",
      a: "Yes. Analytics shows active learners, enrolments, completions, average progress and quiz results over time, with per-course drop-off, a list of the least-completed modules and which learners are inactive. Reports download as CSV, and admins get a short summary email every Monday. Finished courses produce a PDF certificate with a public verification page.",
      keywords: ["track", "progress", "report", "reports", "analytics", "completion", "compliance", "audit", "certificate", "csv", "export", "statistics", "prove", "evidence"],
      links: ["signup"],
    },
    {
      id: "charge",
      q: "Can I charge learners for my courses?",
      a: "SkillsAcademy.ai does not take payments for your courses. If you want to charge, add a link to your own payment page to the course, learners are sent there to pay, and you then enrol them. Courses with no price and no link are free for learners to join with one click.",
      keywords: ["pay", "pay for courses", "learners pay", "charge", "sell", "paid", "payment", "payments", "revenue", "income", "monetise", "monetize", "ecommerce", "checkout", "stripe", "learners pay", "fees"],
      links: ["pricing"],
    },
    {
      id: "promote",
      q: "Can I promote my courses?",
      a: `${f.plans.filter((p) => p.hasPromotion).map((p) => p.name).join(" and ") || "The higher plans"} include promotion tools: public links and downloadable QR codes for courses and modules, campaign tags and promotion emails, plus share buttons on public course pages. Every plan can email its own learners.`,
      keywords: ["promote", "promotion", "marketing", "share", "qr", "link", "social", "advertise", "campaign", "email learners"],
      links: ["pricing"],
    },
    {
      id: "support",
      q: "What support do I get?",
      a: (() => {
        const lines = f.plans.map((p) => ({ n: p.name, s: p.features.filter((x) => /support|success manager|sla/i.test(x)) })).filter((x) => x.s.length);
        return lines.length ? `Support depends on the plan: ${lines.map((x) => `${x.n} – ${x.s.join(", ")}`).join("; ")}.` : "Support options are listed with each plan in the Pricing section.";
      })() + ` Inside your academy there is also a built-in Help assistant that answers how-to questions for admins.${f.contactEmail ? ` To talk to a person before you sign up, email ${f.contactEmail}.` : " To talk to a person before you sign up, use the contact section of the home page."}`,
      keywords: ["support", "help", "contact", "talk", "person", "human", "sales", "email", "phone", "call", "speak", "manager", "sla", "onboarding", "training"],
      links: ["contact"],
    },
    {
      id: "discount",
      q: "Do you offer discounts for charities or public-sector bodies, or special terms?",
      a: `The prices shown are what the plans cost. If you are a charity or public-sector body, or need something different (for example paying by invoice or a bigger set-up), please get in touch and ask: this website chat cannot agree discounts or special terms.${f.contactEmail ? ` Email ${f.contactEmail}.` : ""}`,
      keywords: ["discount", "discounts", "charity", "charities", "nonprofit", "non-profit", "public sector", "education", "school", "offer", "deal", "special", "invoice", "purchase order", "po", "procurement", "tender", "negotiate", "bulk"],
      links: ["contact", "pricing"],
    },
    {
      id: "data",
      q: "How is our data handled? Is it GDPR compliant?",
      a: "We are a UK service and our privacy notice is written for UK GDPR. For your learners' data, your organisation is the controller and we act on your instructions as processor; your academy's content and learners are kept separate from every other academy's. The full details are in our Privacy notice and Terms, which we recommend your own legal or data-protection adviser reads. If you need a signed data-processing agreement or security questionnaire answered, please get in touch before you buy.",
      keywords: ["data", "gdpr", "privacy", "security", "secure", "safe", "protection", "dpa", "processor", "controller", "uk", "hosting", "location", "iso", "soc", "penetration", "encrypt", "compliance", "legal"],
      links: ["privacy", "terms", "contact"],
    },
    {
      id: "cancel",
      q: "Can I cancel any time?",
      a: "Plans are monthly and each academy has its own. An academy admin can cancel from that academy's Billing page; no further payments are taken, and the academy is archived 24 hours after the request (you can withdraw the request before then). Please read the Terms for the exact conditions.",
      keywords: ["cancel", "cancellation", "contract", "notice", "refund", "leave", "stop", "lock in", "lock-in", "commitment", "minimum term", "monthly"],
      links: ["terms"],
    },
    {
      id: "limits",
      q: "What does it not do yet?",
      a: "To be upfront: learners cannot pay through the platform (you use your own payment page), there is no mobile app, no community or discussion network beyond module forums, and no single sign-on (SSO) or LTI connection at present. If any of these matter to you, please ask us before you sign up so you can judge the fit honestly.",
      keywords: ["not", "cannot", "can't", "missing", "limitations", "limits", "sso", "single sign on", "lti", "mobile", "app", "ios", "android", "integration", "integrations", "api", "roadmap", "future", "coming"],
      links: ["contact", "pricing"],
    },
    {
      id: "compare",
      q: "How does it compare with Thinkific, Teachable, Kajabi or TalentLMS?",
      a: "Every platform is good at different things. SkillsAcademy.ai is aimed at organisations training their own people, with AI course creation, certificates, reporting and a branded academy included. Some alternatives offer things we don't yet, such as learner checkout, single sign-on or a mobile app, so please check our list of limits against your must-haves, and ask us if you would like a fair view for your situation.",
      keywords: ["compare", "comparison", "versus", "vs", "alternative", "competitor", "thinkific", "teachable", "kajabi", "talentlms", "moodle", "better", "different", "why choose"],
      links: ["contact"],
    },
  ];
  return items;
}

/** The guide the assistant answers from: live plan and pack facts plus every FAQ answer. */
export function salesGuideText(f: SalesFacts): string {
  const lines: string[] = [];
  lines.push("PLANS (live from the platform; prices are per month in GBP):");
  for (const p of f.plans) lines.push(`- ${planLine(p)}${p.features.length ? `. Includes: ${p.features.join("; ")}` : ""}${p.hasPromotion ? ". Includes promotion tools" : ""}`);
  lines.push(f.hasTrial ? `FREE TRIAL: ${f.trialPhrase}.` : "FREE TRIAL: none at the moment.");
  lines.push(`NEW SIGN-UPS: ${f.signupsOpen ? "open" : "paused"}.`);
  if (f.packs.length) {
    lines.push("TOP-UP PACKS (bought by an academy admin after the plan's monthly allowance is used; never expire; used after the monthly allowance):");
    for (const p of f.packs) lines.push(`- ${p.quantity} ${TOPUP_LABEL[p.kind].many} for ${money(p.price_pence)} (${p.name})${p.kind === "avatar" ? ", Growth and Enterprise only" : ""}`);
  }
  lines.push(f.contactEmail ? `CONTACT EMAIL: ${f.contactEmail}` : "CONTACT: no public email is published; point to the contact section of the home page.");
  lines.push("", "QUESTIONS AND ANSWERS:");
  for (const i of faqItems(f)) lines.push(`Q: ${i.q}\nA: ${i.a}${i.steps ? "\n" + i.steps.map((x, n) => `  ${n + 1}. ${x}`).join("\n") : ""}`);
  return lines.join("\n");
}

const STOP = new Set(["the", "a", "an", "and", "or", "is", "are", "do", "does", "can", "i", "we", "you", "your", "my", "our", "to", "of", "for", "in", "on", "it", "how", "what", "with", "be", "have", "any", "me", "us", "this", "that", "there", "get", "will"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9£' -]+/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w));

/** The closest FAQ answers to a question (keyword match), best first; empty when nothing matches. Used when the AI is off or busy. */
export function searchFaq(items: FaqItem[], question: string, n = 2): FaqItem[] {
  const qw = words(question);
  if (qw.length === 0) return [];
  const scored = items.map((it) => {
    let score = 0;
    const kw = it.keywords.map((k) => k.toLowerCase());
    const text = `${it.q} ${it.a}`.toLowerCase();
    for (const w of qw) {
      if (kw.includes(w)) score += 3;
      else if (kw.some((k) => k.includes(w) && w.length >= 4)) score += 2;
      else if (text.includes(w) && w.length >= 4) score += 1;
    }
    const phrase = question.toLowerCase();
    for (const k of kw) if (k.includes(" ") && phrase.includes(k)) score += 3;
    return { it, score };
  });
  return scored.filter((s) => s.score >= 3).sort((a, b) => b.score - a.score).slice(0, n).map((s) => s.it);
}
