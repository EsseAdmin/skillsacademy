// Interactive learning content: shapes and strict sanitisers for what the AI writes. Like lib/moduleContent.ts this knows nothing
// about Anthropic, the database or file formats. The AI only ever supplies TEXT and small choices from fixed lists (a mood, a
// kind of animation, an emoji); the pages themselves are built by our own templates (lib/generators/interactive.ts), so the AI
// never writes markup or code that runs in a learner's browser.
import { clampText } from "@/lib/moduleContent";

export const INTERACTIVE_FORMATS = ["STORY", "ANIMATION", "FLASHCARDS", "MATCHING", "EXPLORE"] as const;
export type InteractiveFormat = (typeof INTERACTIVE_FORMATS)[number];

export const INTERACTIVE_LABEL: Record<InteractiveFormat, string> = {
  STORY: "Branching story",
  ANIMATION: "Animated explainer",
  FLASHCARDS: "Flashcards",
  MATCHING: "Matching game",
  EXPLORE: "Click-to-explore",
};
export const INTERACTIVE_ICON: Record<InteractiveFormat, string> = { STORY: "📖", ANIMATION: "🎞️", FLASHCARDS: "🃏", MATCHING: "🧩", EXPLORE: "🔎" };
// One line each, shown to the person writing a request and used in the planner's instructions.
export const INTERACTIVE_HELP: Record<InteractiveFormat, string> = {
  STORY: "a story with decisions: the learner makes choices in a realistic scenario and sees the consequences",
  ANIMATION: "an animated explainer: scenes with moving diagrams (steps, cycles, timelines, comparisons, counters) and a caption",
  FLASHCARDS: "flip cards for learning terms, facts and definitions, with a 'got it / practise again' loop",
  MATCHING: "a matching game: pair terms with their meanings, examples or answers",
  EXPLORE: "a click-to-explore page: a set of topics the learner opens one by one",
};
export const INTERACTIVE_MINUTES: Record<InteractiveFormat, number> = { STORY: 12, ANIMATION: 6, FLASHCARDS: 8, MATCHING: 6, EXPLORE: 8 };

export const ILIMITS = {
  minScenes: 4,
  maxScenes: 10,
  maxChoices: 3,
  minAnimScenes: 3,
  maxAnimScenes: 8,
  maxItems: 5,
  minCards: 4,
  maxCards: 14,
  minPairs: 4,
  maxPairs: 8,
  minTopics: 3,
  maxTopics: 6,
};

const asRecord = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A short emoji (or nothing). Anything with letters, digits or markup characters is dropped. */
export function cleanEmoji(v: unknown): string {
  const s = clampText(v, 12);
  return /^[\p{Extended_Pictographic}‍️\u{1F3FB}-\u{1F3FF}]{1,8}$/u.test(s) ? s : "";
}

function cleanId(v: unknown): string {
  return clampText(v, 40).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
}

// ---------------------------------------------------------------- story
export const STORY_MOODS = ["calm", "tense", "happy", "serious", "urgent"] as const;
export type StoryMood = (typeof STORY_MOODS)[number];
export const STORY_OUTCOMES = ["good", "ok", "poor"] as const;
export type StoryOutcome = (typeof STORY_OUTCOMES)[number];

export interface StoryChoice { text: string; next: string; feedback: string; points: number }
export interface StoryScene {
  id: string;
  text: string;
  speaker: string;
  mood: StoryMood;
  emoji: string;
  choices: StoryChoice[];
  ending?: { outcome: StoryOutcome; summary: string };
}
export interface StoryContent { title: string; intro: string; startId: string; scenes: StoryScene[] }

/**
 * A branching story as a graph of scenes. After cleaning, the graph is always playable: every scene can be reached from the start,
 * every scene either has at least one working choice or is an ending, and from every scene some ending can be reached (so a
 * learner can never be stuck in a loop with no way out). Returns null if too little is left to be a story.
 */
export function sanitizeStory(raw: unknown, fallbackTitle: string): StoryContent | null {
  const r = asRecord(raw);
  if (!r) return null;
  const byId = new Map<string, StoryScene>();
  for (const s of asArray(r.scenes).slice(0, ILIMITS.maxScenes)) {
    const sr = asRecord(s);
    if (!sr) continue;
    const id = cleanId(sr.id);
    const text = clampText(sr.text, 700);
    if (!id || !text || byId.has(id)) continue;
    const moodRaw = String(sr.mood ?? "");
    const choices: StoryChoice[] = [];
    for (const c of asArray(sr.choices).slice(0, ILIMITS.maxChoices)) {
      const cr = asRecord(c);
      if (!cr) continue;
      const ctext = clampText(cr.text, 160);
      const next = cleanId(cr.next);
      if (!ctext || !next) continue;
      const pts = typeof cr.points === "number" ? Math.trunc(cr.points) : 0;
      choices.push({ text: ctext, next, feedback: clampText(cr.feedback, 300), points: Math.min(2, Math.max(0, pts)) });
    }
    const er = asRecord(sr.ending);
    const ending = er
      ? { outcome: (STORY_OUTCOMES as readonly string[]).includes(String(er.outcome)) ? (er.outcome as StoryOutcome) : ("ok" as StoryOutcome), summary: clampText(er.summary, 500, "That is the end of this scenario.") }
      : undefined;
    byId.set(id, {
      id,
      text,
      speaker: clampText(sr.speaker, 40),
      mood: (STORY_MOODS as readonly string[]).includes(moodRaw) ? (moodRaw as StoryMood) : "calm",
      emoji: cleanEmoji(sr.emoji),
      choices: ending ? [] : choices,
      ...(ending ? { ending } : {}),
    });
  }
  const startRaw = cleanId(r.startId);
  const startId = byId.has(startRaw) ? startRaw : [...byId.keys()][0];
  if (!startId) return null;

  // Repair until stable: drop choices that lead nowhere or can never reach an ending, turn dead ends into endings.
  for (let round = 0; round < 12; round++) {
    let changed = false;
    for (const s of byId.values()) {
      const kept = s.choices.filter((c) => byId.has(c.next) && c.next !== s.id);
      if (kept.length !== s.choices.length) { s.choices = kept; changed = true; }
      if (!s.ending && s.choices.length === 0) {
        s.ending = { outcome: "ok", summary: "That is the end of this scenario." };
        changed = true;
      }
    }
    // Scenes from which an ending can be reached (walk the graph backwards from the endings).
    const canEnd = new Set<string>([...byId.values()].filter((s) => s.ending).map((s) => s.id));
    for (let grow = true; grow; ) {
      grow = false;
      for (const s of byId.values()) if (!canEnd.has(s.id) && s.choices.some((c) => canEnd.has(c.next))) { canEnd.add(s.id); grow = true; }
    }
    for (const s of byId.values()) {
      const kept = s.choices.filter((c) => canEnd.has(c.next));
      if (kept.length !== s.choices.length) { s.choices = kept; changed = true; }
    }
    if (!changed) break;
  }

  // Keep only scenes reachable from the start.
  const reach = new Set<string>([startId]);
  const queue = [startId];
  while (queue.length) for (const c of byId.get(queue.shift()!)!.choices) if (!reach.has(c.next)) { reach.add(c.next); queue.push(c.next); }
  const scenes = [...byId.values()].filter((s) => reach.has(s.id));
  if (scenes.length < ILIMITS.minScenes - 1 || !scenes.some((s) => s.ending) || byId.get(startId)!.ending) return null;
  return { title: clampText(r.title, 140, fallbackTitle), intro: clampText(r.intro, 600), startId, scenes };
}

// ---------------------------------------------------------------- animation
export const ANIMATION_VISUALS = ["icon", "steps", "cycle", "compare", "counter", "timeline"] as const;
export type AnimationVisual = (typeof ANIMATION_VISUALS)[number];
export interface AnimationScene {
  title: string;
  caption: string;
  visual: AnimationVisual;
  emoji: string;
  items: string[];
  items2: string[];
  leftLabel: string;
  rightLabel: string;
  value: number;
  unit: string;
}
export interface AnimationContent { title: string; scenes: AnimationScene[] }

const list = (v: unknown, max: number, len: number) => asArray(v).slice(0, max).map((x) => clampText(x, len)).filter(Boolean);

export function sanitizeAnimation(raw: unknown, fallbackTitle: string): AnimationContent | null {
  const r = asRecord(raw);
  if (!r) return null;
  const scenes: AnimationScene[] = [];
  for (const s of asArray(r.scenes).slice(0, ILIMITS.maxAnimScenes)) {
    const sr = asRecord(s);
    if (!sr) continue;
    const title = clampText(sr.title, 100);
    const caption = clampText(sr.caption, 420);
    if (!title || !caption) continue;
    const items = list(sr.items, ILIMITS.maxItems, 70);
    const items2 = list(sr.items2, ILIMITS.maxItems, 70);
    const value = typeof sr.value === "number" && Number.isFinite(sr.value) ? Math.min(1_000_000_000, Math.max(-1_000_000_000, sr.value)) : NaN;
    let visual: AnimationVisual = (ANIMATION_VISUALS as readonly string[]).includes(String(sr.visual)) ? (sr.visual as AnimationVisual) : "icon";
    // A visual that has nothing to show falls back to the nearest one that works.
    if (visual === "compare" && (items.length < 1 || items2.length < 1)) visual = items.length >= 2 ? "steps" : "icon";
    if ((visual === "steps" || visual === "cycle" || visual === "timeline") && items.length < 2) visual = "icon";
    if (visual === "counter" && Number.isNaN(value)) visual = "icon";
    scenes.push({ title, caption, visual, emoji: cleanEmoji(sr.emoji), items, items2, leftLabel: clampText(sr.leftLabel, 40), rightLabel: clampText(sr.rightLabel, 40), value: Number.isNaN(value) ? 0 : value, unit: clampText(sr.unit, 30) });
  }
  if (scenes.length < ILIMITS.minAnimScenes) return null;
  return { title: clampText(r.title, 140, fallbackTitle), scenes };
}

// ---------------------------------------------------------------- flashcards, matching, explore
export interface FlashcardsContent { title: string; intro: string; cards: { front: string; back: string }[] }
export function sanitizeFlashcards(raw: unknown, fallbackTitle: string): FlashcardsContent | null {
  const r = asRecord(raw);
  if (!r) return null;
  const seen = new Set<string>();
  const cards: { front: string; back: string }[] = [];
  for (const c of asArray(r.cards).slice(0, ILIMITS.maxCards)) {
    const cr = asRecord(c);
    if (!cr) continue;
    const front = clampText(cr.front, 220);
    const back = clampText(cr.back, 500);
    if (!front || !back || seen.has(front.toLowerCase())) continue;
    seen.add(front.toLowerCase());
    cards.push({ front, back });
  }
  if (cards.length < ILIMITS.minCards) return null;
  return { title: clampText(r.title, 140, fallbackTitle), intro: clampText(r.intro, 500), cards };
}

export interface MatchingContent { title: string; intro: string; pairs: { left: string; right: string }[] }
export function sanitizeMatching(raw: unknown, fallbackTitle: string): MatchingContent | null {
  const r = asRecord(raw);
  if (!r) return null;
  const lefts = new Set<string>();
  const rights = new Set<string>();
  const pairs: { left: string; right: string }[] = [];
  for (const p of asArray(r.pairs).slice(0, ILIMITS.maxPairs)) {
    const pr = asRecord(p);
    if (!pr) continue;
    const left = clampText(pr.left, 120);
    const right = clampText(pr.right, 200);
    // Both sides must be unique, or a learner could not tell which one is "the" right match.
    if (!left || !right || lefts.has(left.toLowerCase()) || rights.has(right.toLowerCase())) continue;
    lefts.add(left.toLowerCase());
    rights.add(right.toLowerCase());
    pairs.push({ left, right });
  }
  if (pairs.length < ILIMITS.minPairs) return null;
  return { title: clampText(r.title, 140, fallbackTitle), intro: clampText(r.intro, 500, "Match each item on the left with the right answer."), pairs };
}

export interface ExploreContent { title: string; intro: string; topics: { title: string; emoji: string; body: string }[] }
export function sanitizeExplore(raw: unknown, fallbackTitle: string): ExploreContent | null {
  const r = asRecord(raw);
  if (!r) return null;
  const topics: { title: string; emoji: string; body: string }[] = [];
  for (const t of asArray(r.topics).slice(0, ILIMITS.maxTopics)) {
    const tr = asRecord(t);
    if (!tr) continue;
    const title = clampText(tr.title, 80);
    const body = clampText(tr.body, 900);
    if (!title || !body) continue;
    topics.push({ title, emoji: cleanEmoji(tr.emoji), body });
  }
  if (topics.length < ILIMITS.minTopics) return null;
  return { title: clampText(r.title, 140, fallbackTitle), intro: clampText(r.intro, 500, "Open each topic to learn more."), topics };
}

export type InteractiveContent =
  | { format: "STORY"; content: StoryContent }
  | { format: "ANIMATION"; content: AnimationContent }
  | { format: "FLASHCARDS"; content: FlashcardsContent }
  | { format: "MATCHING"; content: MatchingContent }
  | { format: "EXPLORE"; content: ExploreContent };

export function sanitizeInteractive(format: InteractiveFormat, raw: unknown, fallbackTitle: string): InteractiveContent | null {
  switch (format) {
    case "STORY": { const c = sanitizeStory(raw, fallbackTitle); return c && { format, content: c }; }
    case "ANIMATION": { const c = sanitizeAnimation(raw, fallbackTitle); return c && { format, content: c }; }
    case "FLASHCARDS": { const c = sanitizeFlashcards(raw, fallbackTitle); return c && { format, content: c }; }
    case "MATCHING": { const c = sanitizeMatching(raw, fallbackTitle); return c && { format, content: c }; }
    case "EXPLORE": { const c = sanitizeExplore(raw, fallbackTitle); return c && { format, content: c }; }
  }
}
