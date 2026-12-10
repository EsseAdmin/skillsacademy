// A stand-in for what the model answers to the content-writing tools (outline calls and part-writing calls), shared by the unit test
// (scripts/interactive-test.ts) and the browser tests. It reads the request text the way the real model would: which parts were
// asked for ("Write ONLY these …" followed by a numbered or dashed list) and answers exactly those.
const words = (n, w) => Array.from({ length: n }, (_, i) => `${w} point number ${i + 1} explained clearly for learners`).join(". ") + ".";

/** The parts a "Write ONLY …" request asks for. Numbered lines ("1. Heading — focus") or dashed lines ("- id: gist"). */
export function requestedParts(text) {
  const tail = String(text).split("Write ONLY")[1] || "";
  const body = tail.split("\n").slice(1).join("\n");
  const numbered = [...body.matchAll(/^\d+\. (.+?)(?: — .*)?$/gm)].map((m) => m[1].trim());
  if (numbered.length) return numbered;
  return [...body.matchAll(/^- ([a-z0-9-]+):/gm)].map((m) => m[1]);
}

const STORY_PLAN = {
  title: "The angry customer",
  intro: "A customer is upset about a late delivery. What do you do?",
  startId: "start",
  scenes: [
    { id: "start", gist: "The customer phones and shouts.", speaker: "Customer", mood: "tense", emoji: "📞", choices: [{ text: "Listen calmly and apologise", next: "listen", points: 2 }, { text: "Tell them it is not your fault", next: "defend", points: 0 }] },
    { id: "listen", gist: "You hear the whole problem.", speaker: "You", mood: "calm", emoji: "👂", choices: [{ text: "Offer a clear fix and a date", next: "end-good", points: 2 }, { text: "Promise vaguely to look into it", next: "end-ok", points: 1 }] },
    { id: "defend", gist: "The customer gets angrier.", speaker: "Customer", mood: "urgent", emoji: "😡", choices: [{ text: "Hang up", next: "end-poor", points: 0 }, { text: "Take a breath and apologise now", next: "listen", points: 1 }] },
    { id: "end-good", gist: "Customer is happy.", mood: "happy", emoji: "🎉", outcome: "good", choices: [] },
    { id: "end-ok", gist: "Customer waits and is unsure.", mood: "serious", emoji: "🤔", outcome: "ok", choices: [] },
    { id: "end-poor", gist: "Customer complains publicly.", mood: "serious", emoji: "💥", outcome: "poor", choices: [] },
  ],
};

export function toolInput(name, text) {
  const asked = requestedParts(text);
  switch (name) {
    case "plan_slide_deck":
      return { deckTitle: "Evacuation procedures", slides: Array.from({ length: 7 }, (_, i) => ({ title: `Slide ${i + 1}: key idea`, focus: `What slide ${i + 1} teaches` })) };
    case "write_slides":
      return { slides: asked.map((t) => ({ title: t, bullets: ["Know the alarm sound", "Use the nearest safe exit", "Never use lifts", "Meet at the assembly point"], notes: words(3, "Say") })) };
    case "plan_handout":
      return { title: "Giving feedback", intro: words(2, "Intro"), sections: Array.from({ length: 5 }, (_, i) => ({ heading: `Section ${i + 1}`, focus: `About part ${i + 1}` })) };
    case "plan_exercises":
      return { title: "Exercises: Evacuation", intro: words(2, "Do"), sections: Array.from({ length: 5 }, (_, i) => ({ heading: i < 4 ? `Exercise ${i + 1}: Spot the risk` : "Reflection", focus: "Practise it" })) };
    case "write_sections":
      return { sections: asked.map((h) => ({ heading: h, paragraphs: [words(3, "Para"), words(2, "More")], bullets: ["Be specific", "Be timely"] })) };
    case "plan_elearning_lesson":
      return { title: "Fire safety check", passMarkPct: 70, pages: Array.from({ length: 4 }, (_, i) => ({ heading: `Page ${i + 1}`, focus: `Teaches thing ${i + 1}` })) };
    case "write_lesson_pages":
      return { pages: asked.map((h) => ({ heading: h, paragraphs: [words(3, "Learn")], bullets: ["Remember this"] })) };
    case "write_quiz":
      return { questions: Array.from({ length: 4 }, (_, i) => ({ question: `Question ${i + 1}: what should you do first?`, options: ["Raise the alarm", "Ignore it", "Hide"], correctIndex: 0, explanation: "Raising the alarm protects everyone." })) };
    case "write_video_script":
      return { script: words(20, "Scene"), durationMinutes: 4 };
    case "plan_text_lesson":
      return { title: "Lesson", description: "A complete written lesson.", parts: Array.from({ length: 3 }, (_, i) => ({ heading: `Part ${i + 1}`, focus: "Cover this", words: 150 })) };
    case "write_text_parts":
      return { parts: asked.map(() => ({ text: Array.from({ length: 3 }, () => words(6, "Idea")).join("\n\n") })) };
    // ----- interactive
    case "plan_story":
      return STORY_PLAN;
    case "write_story_scenes":
      return { scenes: asked.map((id) => { const s = STORY_PLAN.scenes.find((x) => x.id === id); return { id, text: `You are in the scene "${s?.gist}". ${words(2, "Story")}`, feedbacks: (s?.choices || []).map((c) => `That led to something: ${c.text}.`), ...(s && !s.choices.length ? { endingSummary: "This is how it ended, and the lesson is to stay calm." } : {}) }; }) };
    case "write_animation":
      return {
        title: "How a complaint is handled",
        scenes: [
          { title: "The big picture", caption: "Every complaint is a chance to win a customer back.", visual: "icon", emoji: "💬" },
          { title: "The five steps", caption: "Follow the same steps every time.", visual: "steps", items: ["Listen", "Apologise", "Fix", "Follow up", "Learn"] },
          { title: "The loop", caption: "Feedback feeds back into better service.", visual: "cycle", emoji: "🔄", items: ["Complaint", "Resolution", "Review", "Improve"] },
          { title: "Before and after", caption: "What changes when we do it well.", visual: "compare", leftLabel: "Before", rightLabel: "After", items: ["Slow replies", "Unclear owners"], items2: ["Same-day replies", "One named owner"] },
          { title: "The cost of losing a customer", caption: "Keeping customers is cheaper.", visual: "counter", emoji: "💷", value: 5, unit: "times cheaper to keep a customer" },
          { title: "Our timeline", caption: "From the first call to follow-up.", visual: "timeline", items: ["Day 0: call", "Day 1: fix", "Day 7: follow-up"] },
        ],
      };
    case "write_flashcards":
      return { title: "Key terms", intro: "Flip each card.", cards: Array.from({ length: 6 }, (_, i) => ({ front: `Term ${i + 1}`, back: `Meaning of term ${i + 1}` })) };
    case "write_matching_game":
      return { title: "Match the terms", intro: "Match each term with its meaning.", pairs: Array.from({ length: 5 }, (_, i) => ({ left: `Term ${i + 1}`, right: `Meaning ${i + 1}` })) };
    case "write_explore_page":
      return { title: "Explore the topic", intro: "Open each topic.", topics: Array.from({ length: 4 }, (_, i) => ({ title: `Topic ${i + 1}`, emoji: "🔹", body: `Everything about topic ${i + 1}. ${words(2, "Fact")}` })) };
    default:
      return null;
  }
}
