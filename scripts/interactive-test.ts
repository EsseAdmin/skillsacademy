// Tests for pass 68: the content agent's reliability (small parallel AI calls, one counted action per module, specific error
// reasons, automatic retry of brief failures) and interactive content (branching stories, animations, flashcards, matching,
// click-to-explore): sanitisers, the generated SCORM packages, and the content agent building them. The Anthropic API is faked
// by a local HTTP server. Also writes sample pages for scripts/interactive-e2e.mjs to play in a browser.
//
//   DATABASE_URL=postgres://… npx tsx scripts/interactive-test.ts
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toolInput } from "./helpers/fake-content-ai.mjs";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}

// ---------------- fake Anthropic API ----------------
type Mode = { kind: "ok" } | { kind: "truncate-once" } | { kind: "status"; status: number; times: number } | { kind: "truncate" } | { kind: "empty" };
let mode: Mode = { kind: "ok" };
let delayMs = 0;
const seen: { name: string; at: number; max: number }[] = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    const name = j.tool_choice?.name || "";
    const text = typeof j.messages?.[0]?.content === "string" ? j.messages[0].content : JSON.stringify(j.messages?.[0]?.content);
    seen.push({ name, at: Date.now(), max: j.max_tokens });
    const truncateNow = mode.kind === "truncate" || (mode.kind === "truncate-once" && seen.length === 1);
    setTimeout(() => {
      if (mode.kind === "status" && mode.times > 0) {
        mode.times--;
        res.writeHead(mode.status, { "content-type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "simulated" } }));
        return;
      }
      const input = mode.kind === "empty" ? {} : toolInput(name, text);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "fake", stop_reason: truncateNow ? "max_tokens" : "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "t", name, input }], usage: { input_tokens: 10, output_tokens: 10 } }));
    }, delayMs);
  });
});
process.env.ANTHROPIC_API_KEY = "sk-ant-fake";
process.env.ANTHROPIC_BASE_URL = "http://localhost:4031";

async function main() {
  await new Promise<void>((r) => server.listen(4031, r));
  const I = await import("../lib/interactiveContent");
  const { buildInteractiveZip, interactiveHtml } = await import("../lib/generators/interactive");
  const { readScormZip } = await import("../lib/scorm/install");
  const G = await import("../lib/aiModuleContent");
  const F = await import("../lib/aiFailure");
  const { withAiMeter, getAiUsage } = await import("../lib/aiUsage");
  const { ensureSeed } = await import("../lib/seed");
  const { Academies, Users, Courses, Modules } = await import("../lib/queries");
  const { sanitizeAgentPlan, startAgentRequest } = await import("../lib/contentAgent");
  const { runBuildStep, buildProgress, MAX_AUTO_RETRIES } = await import("../lib/aiBuildJobs");
  const { queryOne } = await import("../lib/db");
  const { buildModulePack } = await import("../lib/aiModuleBuild");

  // ================= sanitisers =================
  const story = I.sanitizeStory(toolInput("plan_story", "") && {
    title: "T", intro: "i", startId: "a",
    scenes: [
      { id: "a", text: "Start", choices: [{ text: "go b", next: "b" }, { text: "go nowhere", next: "zzz" }] },
      { id: "b", text: "Loop", choices: [{ text: "back", next: "a" }, { text: "to c", next: "c" }] },
      { id: "c", text: "Dead end without choices" },
      { id: "d", text: "Unreachable", choices: [{ text: "x", next: "c" }] },
      { id: "e", text: "Loop only", choices: [{ text: "again", next: "e2" }] },
      { id: "e2", text: "Loop only 2", choices: [{ text: "again", next: "e" }] },
    ],
  }, "Fallback");
  check("story: dead ends become endings, bad links are dropped, unreachable scenes removed", !!story && story.scenes.some((s) => s.id === "c" && s.ending) && !story.scenes.some((s) => s.id === "d") && story.scenes.find((s) => s.id === "a")!.choices.every((c) => c.next !== "zzz"));
  check("story: a loop with no way out is removed", !!story && !story.scenes.some((s) => s.id === "e" || s.id === "e2"));
  check("story: every remaining scene has a choice or is an ending", !!story && story.scenes.every((s) => s.ending || s.choices.length > 0));
  check("story: nothing usable gives null", I.sanitizeStory({ title: "x", scenes: [{ id: "a", text: "only" }] }, "F") === null && I.sanitizeStory("nope", "F") === null);
  const anim = I.sanitizeAnimation({ scenes: [
    { title: "A", caption: "c", visual: "steps", items: ["only one"] },
    { title: "B", caption: "c", visual: "counter", value: "x" },
    { title: "C", caption: "c", visual: "compare", items: ["l"], items2: [] },
    { title: "D", caption: "c", visual: "<script>", emoji: "abc<script>" },
  ] }, "F");
  check("animation: visuals without data fall back to one that works; unknown visuals and text 'emoji' are neutralised", !!anim && anim.scenes.map((s) => s.visual).join() === "icon,icon,icon,icon" && anim.scenes[3].emoji === "");
  check("flashcards drop duplicates; matching drops repeated sides", I.sanitizeFlashcards({ cards: [{ front: "A", back: "1" }, { front: "a", back: "2" }, { front: "B", back: "3" }, { front: "C", back: "4" }, { front: "D", back: "5" }] }, "F")?.cards.length === 4 && I.sanitizeMatching({ pairs: [{ left: "A", right: "1" }, { left: "B", right: "1" }, { left: "C", right: "3" }, { left: "D", right: "4" }, { left: "E", right: "5" }] }, "F")?.pairs.length === 4);
  check("too little content for a format gives null (not a broken page)", I.sanitizeFlashcards({ cards: [{ front: "A", back: "1" }] }, "F") === null && I.sanitizeExplore({ topics: [] }, "F") === null);

  // ================= generated packages =================
  const out = path.join(os.tmpdir(), "interactive-samples");
  fs.mkdirSync(out, { recursive: true });
  const ctx: import("../lib/aiModuleContent").ModuleContext = { academyName: "Test Academy", courseTitle: "Customer Service", courseDescription: "d", moduleTitle: "Complaints", moduleDescription: "How to handle them" };
  for (const format of I.INTERACTIVE_FORMATS) {
    const content = await G.generateInteractive(format, ctx, { timeoutMs: 20_000 });
    const zip = await buildInteractiveZip(content, crypto.randomUUID(), { primary: "#0F5C66", accent: "#E07A3F" });
    const read = await readScormZip(zip);
    check(`${format}: the package is a valid SCORM zip with a launch page`, read.parsed.launchHref === "index.html" && !!read.zip.file("index.html"), read.parsed.launchHref);
    const html = await read.zip.file("index.html")!.async("string");
    check(`${format}: one script, SCORM glue and the brand colour`, (html.match(/<script/g) || []).length === 1 && html.includes("LMSSetValue") && html.includes("--p: #0F5C66"));
    fs.writeFileSync(path.join(out, `${format}.html`), html);
  }
  const evil = interactiveHtml({ format: "EXPLORE", content: { title: "</script><script>window.__pwned=1</script>", intro: "<img src=x onerror=window.__pwned=1>", topics: Array.from({ length: 3 }, (_, i) => ({ title: `<b>T${i}</b>`, emoji: "🔹", body: "</script><script>window.__pwned=1</script>" })) } }, { primary: "red;}</style><script>x</script>", accent: "#abcdef" });
  check("hostile text cannot close the script tag or add one", (evil.match(/<script/g) || []).length === 1 && !evil.includes("</script><script>") && !evil.includes("red;}"));
  fs.writeFileSync(path.join(out, "EVIL.html"), evil);

  // ================= chunked generation =================
  await ensureSeed();
  const A = (await Academies.bySlug("brightwave"))!;
  const admin = (await Users.byAcademyAndEmail(A.id, "admin@brightwave.example"))!;
  const metered = <T,>(fn: () => Promise<T>) => withAiMeter({ academyId: A.id, userId: admin.id, source: "agent", label: "pass68" }, fn);

  delayMs = 400;
  seen.length = 0;
  const before = await getAiUsage(A.id);
  const t0 = Date.now();
  const deck = await metered(() => G.generateSlides(ctx, { timeoutMs: 20_000 }));
  const took = Date.now() - t0;
  const after = await getAiUsage(A.id);
  const names = seen.map((s) => s.name);
  check("slides: an outline call, then the slides in small batches", names[0] === "plan_slide_deck" && names.filter((n) => n === "write_slides").length === 3 && deck.slides.length === 7, names.join(","));
  check("slides: the batches ran at the same time (not one after another)", took < 400 * 2 + 500, `${took}ms for ${names.length} calls of 400ms`);
  check("slides: the whole deck counted as ONE AI action", after.used === before.used + 1, `${before.used} → ${after.used}`);
  check("slides: tokens of every call were recorded against that one action", after.inputTokens - before.inputTokens === 40 && after.outputTokens - before.outputTokens === 40, `${after.inputTokens - before.inputTokens}/${after.outputTokens - before.outputTokens}`);
  const batchTimes = seen.filter((s) => s.name === "write_slides").map((s) => s.at);
  check("slides: the batches were started together", Math.max(...batchTimes) - Math.min(...batchTimes) < 200, `${Math.max(...batchTimes) - Math.min(...batchTimes)}ms apart`);
  delayMs = 0;

  const handout = await G.generateDocument(ctx, { timeoutMs: 20_000 });
  const exercises = await G.generateExercises(ctx, { timeoutMs: 20_000 });
  const scorm = await G.generateScorm(ctx, { timeoutMs: 20_000 });
  const lesson = await G.generateTextLesson(ctx, { timeoutMs: 20_000 });
  const video = await G.generateVideoBrief(ctx, { timeoutMs: 20_000 });
  check("handout: all planned sections written", handout.sections.length === 5 && handout.sections.every((s) => s.paragraphs.length > 0));
  check("exercises: all planned exercises written, final Reflection kept", exercises.sections.length === 5 && exercises.sections[4].heading === "Reflection");
  check("scorm: pages and quiz both present", scorm.pages.length === 4 && scorm.questions.length === 4 && scorm.passMarkPct === 70);
  check("text lesson: parts joined into one lesson in order", lesson.content.indexOf("Part 1") < lesson.content.indexOf("Part 2") && lesson.content.indexOf("Part 2") < lesson.content.indexOf("Part 3") && lesson.content.length > 800);
  check("video: still one small call", video.durationMinutes === 4 && video.script.length > 100);
  const storyOut = await G.generateInteractive("STORY", ctx, { timeoutMs: 20_000 });
  check("story: planned, written in parts and merged into a playable graph", storyOut.format === "STORY" && storyOut.content.scenes.length === 6 && storyOut.content.scenes.filter((s) => s.ending).length === 3 && storyOut.content.scenes.every((s) => s.text.length > 10) && storyOut.content.scenes.find((s) => s.id === "start")!.choices.every((c) => c.feedback.length > 5));

  // ================= failures =================
  seen.length = 0;
  mode = { kind: "truncate" };
  const trunc = await G.generateInteractive("FLASHCARDS", ctx, { timeoutMs: 10_000 }).then(() => null, (e) => e);
  check("an answer cut off at the length limit is an error, not half a module", F.describeAiFailure(trunc).kind === "truncated" && /ran out of room/.test(F.describeAiFailure(trunc).message), F.describeAiFailure(trunc).message);
  mode = { kind: "truncate-once" };
  seen.length = 0;
  const roomy = await G.generateInteractive("FLASHCARDS", ctx, { timeoutMs: 20_000 }).then((r) => r, (e) => e);
  check("a call that runs out of room is retried once with more room and then succeeds", !(roomy instanceof Error) && seen.length === 2 && seen[1].max > seen[0].max && seen[0].max >= 3000, seen.map((x) => x.max).join(" → "));
  mode = { kind: "empty" };
  const empty = await G.generateInteractive("MATCHING", ctx, { timeoutMs: 10_000 }).then(() => null, (e) => e);
  check("an empty answer is reported as unusable content", F.describeAiFailure(empty).kind === "invalid" && F.describeAiFailure(empty).transient, F.describeAiFailure(empty).message);
  seen.length = 0;
  mode = { kind: "status", status: 429, times: 1 };
  const busyOnce = await G.generateInteractive("EXPLORE", ctx, { timeoutMs: 15_000 }).then((r) => r, (e) => e);
  check("one 'busy' (429) answer is retried and the module still gets built", !(busyOnce instanceof Error) && seen.length === 2, `${seen.length} calls`);
  seen.length = 0;
  mode = { kind: "status", status: 401, times: 5 };
  const auth = await G.generateInteractive("EXPLORE", ctx, { timeoutMs: 15_000 }).then(() => null, (e) => e);
  check("a rejected API key is reported as such and not retried", F.describeAiFailure(auth).kind === "auth" && seen.length === 1 && /key/i.test(F.describeAiFailure(auth).message), F.describeAiFailure(auth).message);
  mode = { kind: "status", status: 402, times: 5 };
  const credit = await G.generateInteractive("EXPLORE", ctx, { timeoutMs: 15_000 }).then(() => null, (e) => e);
  check("an out-of-credit account is reported as such", F.describeAiFailure(credit).kind === "credit", F.describeAiFailure(credit).message);
  mode = { kind: "ok" };
  delayMs = 3_000;
  const slow = await G.generateInteractive("EXPLORE", ctx, { timeoutMs: 2_500 }).then(() => null, (e) => e);
  check("running out of time is reported as taking too long", F.describeAiFailure(slow).kind === "timeout", F.describeAiFailure(slow).message);
  delayMs = 0;
  check("every failure kind has a plain-language message without internals", [new Error("x"), Object.assign(new Error("m"), { status: 500 }), Object.assign(new Error("m"), { status: 404 }), Object.assign(new Error("m"), { status: 400 }), new Error("Connection error.")].every((e) => { const f = F.describeAiFailure(e); return f.message.length > 20 && !/status|HTTP|stack|Error:/.test(f.message); }));

  // ================= the content agent =================
  const courses = [{ id: "c1", title: "Customer Service", description: "" }];
  const planned = sanitizeAgentPlan({ courseId: "c1", modules: [
    { title: "Angry customer", kind: "INTERACTIVE", format: "story", description: "d", brief: "b" },
    { title: "Explainer", kind: "ANIMATION", description: "d" },
    { title: "Terms", kind: "INTERACTIVE", format: "FLASHCARDS", description: "d" },
    { title: "Mystery", kind: "INTERACTIVE", format: "HOLOGRAM", description: "d" },
    { title: "Quiz", kind: "SCORM", description: "d", format: "STORY" },
  ] }, { prompt: "p", courses });
  const byTitle = (t: string) => planned.modules.find((m) => m.title === t)!;
  check("agent plan: interactive modules keep a valid format (case-insensitive)", byTitle("Angry customer").kind === "INTERACTIVE" && byTitle("Angry customer").format === "STORY" && byTitle("Terms").format === "FLASHCARDS");
  check("agent plan: naming the format as the kind also works; unknown formats default to explore; other kinds carry no format", byTitle("Explainer").kind === "INTERACTIVE" && byTitle("Explainer").format === "ANIMATION" && byTitle("Mystery").format === "EXPLORE" && byTitle("Quiz").format === undefined);
  const capped = sanitizeAgentPlan({ courseId: "c1", modules: Array.from({ length: 12 }, (_, i) => ({ title: `I${i}`, kind: "INTERACTIVE", format: "STORY", description: "d" })) }, { prompt: "p", courses });
  check("agent plan: interactive modules count toward the per-request cap", capped.modules.length === 8 && capped.notes.length > 0, `${capped.modules.length}`);

  // plan → queue → build, using the REAL generators against the fake API
  const session = { userId: admin.id, role: admin.role, academyId: A.id, academySlug: "brightwave", name: admin.name, email: admin.email } as import("../lib/auth").SessionPayload;
  const course = await Courses.create({ academy_id: A.id, created_by: admin.id, title: "Pass68 Course", description: "d", category: "x", price_pence: 0, cover_emoji: "📘" });
  const start = await startAgentRequest(session, {
    prompt: "Make a story, an animation, flashcards, a matching game and an explore page for Pass68 Course.",
    courseId: course.id,
    planner: async () => ({ courseId: course.id, modules: I.INTERACTIVE_FORMATS.map((f) => ({ title: `Interactive ${f}`, kind: "INTERACTIVE", format: f, description: `A ${f} activity`, brief: "Make it practical." })) }),
  });
  check("the agent queues one job per interactive module", start.jobCount === 5 && start.planned.every((p) => p.kind === "INTERACTIVE" && !!p.format), JSON.stringify(start.planned.map((p) => p.format)));
  const usedBefore = (await getAiUsage(A.id)).used;
  let guard = 0;
  let prog = await buildProgress(A.id);
  // (Pictures are best effort and have their own tests; a drawer that gives up keeps this run to the content calls only.)
  const noPictures = async () => { throw new Error("no pictures in this test"); };
  while (prog.pending > 0 && guard++ < 30) prog = await metered(() => runBuildStep(A.id, { budgetMs: 20_000, drawer: noPictures }));
  check("all five interactive modules were built", prog.failed === 0 && prog.pending === 0 && prog.richModuleCount === 5, JSON.stringify(prog));
  const rows = (await import("../lib/db")).queryAll;
  const mods = await rows<{ title: string; content_type: string; study_minutes: number | null }>("SELECT m.title, m.content_type, m.study_minutes FROM course_modules cm JOIN modules m ON m.id = cm.module_id WHERE cm.course_id = $1 ORDER BY cm.order_index", [course.id]);
  check("they are SCORM modules in the course, in order, with study times", mods.length === 5 && mods.every((m) => m.content_type === "SCORM") && mods[0].title === "Interactive STORY" && mods.every((m) => (m.study_minutes ?? 0) >= 6), mods.map((m) => `${m.title}:${m.study_minutes}`).join(" | "));
  const pkgs = await queryOne<{ n: string }>("SELECT count(*) AS n FROM scorm_packages sp JOIN course_modules cm ON cm.module_id = sp.module_id WHERE cm.course_id = $1", [course.id]);
  check("each has an installed SCORM package", Number(pkgs?.n) === 5);
  const usedAfter = (await getAiUsage(A.id)).used;
  check("five interactive modules (a dozen calls) cost five AI actions", usedAfter - usedBefore === 5, `${usedBefore} → ${usedAfter}`);

  // brief failures are retried by the queue itself; real ones are reported with their reason
  let attempts = 0;
  const flaky = { async interactive() { attempts++; if (attempts < 2) throw Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }); return { format: "EXPLORE" as const, content: { title: "Ok", intro: "i", topics: Array.from({ length: 3 }, (_, i) => ({ title: `T${i}`, emoji: "", body: "b" })) } }; } } as unknown as import("../lib/aiModuleBuild").ContentProvider;
  const retryCourse = await Courses.create({ academy_id: A.id, created_by: admin.id, title: "Pass68 Retry", description: "d", category: "x", price_pence: 0, cover_emoji: "📘" });
  await startAgentRequest(session, { prompt: "Make an interactive explore page for Pass68 Retry.", courseId: retryCourse.id, planner: async () => ({ courseId: retryCourse.id, modules: [{ title: "Flaky", kind: "INTERACTIVE", format: "EXPLORE", description: "d" }] }) });
  let p1 = await runBuildStep(A.id, { budgetMs: 10_000, provider: flaky, drawer: noPictures });
  check("a brief failure (a timeout) puts the job back in the queue instead of failing it", p1.failed === 0 && p1.pending === 1, JSON.stringify(p1));
  p1 = await runBuildStep(A.id, { budgetMs: 10_000, provider: flaky, drawer: noPictures });
  check("…and the retry builds it", p1.failed === 0 && p1.richModuleCount === 1 && attempts === 2, JSON.stringify(p1));
  const alwaysSlow = { async interactive() { throw Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }); } } as unknown as import("../lib/aiModuleBuild").ContentProvider;
  const slowCourse = await Courses.create({ academy_id: A.id, created_by: admin.id, title: "Pass68 Slow", description: "d", category: "x", price_pence: 0, cover_emoji: "📘" });
  await startAgentRequest(session, { prompt: "Make an interactive explore page for Pass68 Slow.", courseId: slowCourse.id, planner: async () => ({ courseId: slowCourse.id, modules: [{ title: "Slow", kind: "INTERACTIVE", format: "EXPLORE", description: "d" }] }) });
  let p2 = await runBuildStep(A.id, { budgetMs: 10_000, provider: alwaysSlow });
  for (let i = 0; i < MAX_AUTO_RETRIES + 1 && p2.pending > 0; i++) p2 = await runBuildStep(A.id, { budgetMs: 10_000, provider: alwaysSlow });
  check("a job that keeps failing briefly is reported after the allowed retries, with the real reason", p2.failed === 1 && /took too long/.test(p2.failures[0] ?? ""), JSON.stringify(p2));
  const keyBad = { async interactive() { throw Object.assign(new Error("401 invalid x-api-key"), { status: 401 }); } } as unknown as import("../lib/aiModuleBuild").ContentProvider;
  const badCourse = await Courses.create({ academy_id: A.id, created_by: admin.id, title: "Pass68 Key", description: "d", category: "x", price_pence: 0, cover_emoji: "📘" });
  await startAgentRequest(session, { prompt: "Make an interactive explore page for Pass68 Key.", courseId: badCourse.id, planner: async () => ({ courseId: badCourse.id, modules: [{ title: "Key", kind: "INTERACTIVE", format: "EXPLORE", description: "d" }] }) });
  const p3 = await runBuildStep(A.id, { budgetMs: 10_000, provider: keyBad });
  check("a rejected key fails at once and says so (no pointless retries)", p3.failed === 1 && /API key/i.test(p3.failures[0] ?? ""), JSON.stringify(p3));
  const noneLeft = await buildModulePack({ kind: "INTERACTIVE", format: "STORY", title: "x", description: "d" }, { academyId: A.id, createdByUserId: admin.id, academyName: "A", courseTitle: "c", courseDescription: "d", primaryColor: "#000000", accentColor: "#ffffff", deadline: Date.now() + 10_000, strict: true, provider: { slides: async () => { throw 0; }, document: async () => { throw 0; }, exercises: async () => { throw 0; }, scorm: async () => { throw 0; }, videoBrief: async () => { throw 0; } } as never }).then(() => null, (e) => e);
  check("a provider that can't write interactive content fails the build (no placeholder)", noneLeft instanceof Error && !(await rows<{ id: string }>("SELECT id FROM modules WHERE academy_id = $1 AND title = 'x'", [A.id])).length);

  for (const c of [course, retryCourse, slowCourse, badCourse]) {
    for (const m of await rows<{ id: string }>("SELECT module_id AS id FROM course_modules WHERE course_id = $1", [c.id])) await Modules.remove(m.id);
    await Courses.remove?.(c.id).catch?.(() => {});
  }
}

main()
  .catch((e) => {
    failures++;
    console.log("FAIL - unexpected error ::", e && e.stack ? e.stack : e);
  })
  .finally(() => {
    server.close();
    console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
