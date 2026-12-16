// Plays each interactive format (story, animation, flashcards, matching, explore) in a real browser against a fake SCORM 1.2
// LMS (window.API) and checks what a learner sees and what is reported back: completion and score. Needs the sample pages that
// scripts/interactive-test.ts writes to <tmp>/interactive-samples.
//   DATABASE_URL=… npx tsx scripts/interactive-test.ts && node scripts/interactive-e2e.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const DIR = process.env.INTERACTIVE_SAMPLES || path.join(os.tmpdir(), "interactive-samples");
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });

const FAKE_LMS = () => {
  const log = { values: {}, calls: [], finished: false };
  window.__scorm = log;
  window.API = {
    LMSInitialize: () => { log.calls.push("init"); return "true"; },
    LMSSetValue: (k, v) => { log.values[k] = v; log.calls.push("set:" + k + "=" + v); return "true"; },
    LMSGetValue: () => "",
    LMSCommit: () => "true",
    LMSFinish: () => { log.finished = true; return "true"; },
    LMSGetLastError: () => "0", LMSGetErrorString: () => "", LMSGetDiagnostic: () => "",
  };
};

async function open(format, { width = 900, reduced = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  await ctx.addInitScript(FAKE_LMS);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.setContent(fs.readFileSync(path.join(DIR, `${format}.html`), "utf8"), { waitUntil: "load" });
  return { page, errors, ctx };
}
const scorm = (page) => page.evaluate(() => window.__scorm);

try {
  // ---------------- story ----------------
  {
    const { page, errors, ctx } = await open("STORY");
    check("story: intro with a Start button, nothing completed yet", (await page.locator("button:has-text('Start the story')").count()) === 1 && (await scorm(page)).values["cmi.core.lesson_status"] === "incomplete");
    await page.click("button:has-text('Start the story')");
    check("story: the first scene shows its text and two choices", /shouts|phones/i.test(await page.locator(".story-text").innerText()) && (await page.locator(".choice").count()) === 2);
    await page.click(".choice:has-text('Listen calmly')");
    check("story: a choice shows its consequence and locks the other choices", (await page.locator(".fb").count()) === 1 && (await page.locator(".choice[disabled]").count()) === 2);
    await page.click("button:has-text('Continue')");
    await page.click(".choice:has-text('Offer a clear fix')");
    await page.click("button:has-text('Continue')");
    check("story: the good ending shows its outcome and a recap of the choices", /strong outcome/i.test(await page.locator(".badge").innerText()) && (await page.locator("ol li").count()) === 2);
    let s = await scorm(page);
    check("story: completion and a score of 100 are reported for the good ending", s.values["cmi.core.lesson_status"] === "completed" && s.values["cmi.core.score.raw"] === "100" && s.values["cmi.core.score.max"] === "100", JSON.stringify(s.values));
    await page.click("button:has-text('Play again')");
    check("story: Play again restarts at the first scene", (await page.locator(".choice").count()) === 2 && (await page.locator(".badge").count()) === 0);
    await page.click(".choice:has-text('not your fault')");
    await page.click("button:has-text('Continue')");
    await page.click(".choice:has-text('Hang up')");
    await page.click("button:has-text('Continue')").catch(() => {});
    s = await scorm(page);
    check("story: the poor ending reports a lower score", s.values["cmi.core.score.raw"] === "40", s.values["cmi.core.score.raw"]);
    check("story: no script errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------------- animation ----------------
  {
    const { page, errors, ctx } = await open("ANIMATION");
    check("animation: starts on scene 1 with a progress bar, playing automatically", /big picture/i.test(await page.locator(".stage h2").innerText()) && (await page.locator("button:has-text('Pause')").count()) === 1);
    await page.click("button:has-text('Pause')");
    check("animation: Pause stops autoplay (button becomes Play)", (await page.locator("button:has-text('Play')").count()) === 1);
    await page.click("button:has-text('Next')");
    check("animation: steps visual shows five steps", (await page.locator(".step").count()) === 5);
    await page.click("button:has-text('Next')");
    check("animation: cycle visual shows four nodes", (await page.locator(".cyc .node").count()) === 4);
    await page.click("button:has-text('Next')");
    check("animation: compare visual shows two columns", (await page.locator(".col").count()) === 2 && /Before/.test(await page.locator(".cmp").innerText()));
    await page.click("button:has-text('Next')");
    await page.waitForFunction(() => document.querySelector(".num")?.textContent === "5", null, { timeout: 4000 });
    check("animation: the counter counts up to its value", (await page.locator(".unit").innerText()).includes("cheaper"));
    check("animation: not completed before the last scene", (await scorm(page)).values["cmi.core.lesson_status"] === "incomplete");
    await page.click("button:has-text('Next')");
    check("animation: timeline visual shows three events", (await page.locator(".tl .ev").count()) === 3);
    check("animation: seeing the last scene completes it", (await scorm(page)).values["cmi.core.lesson_status"] === "completed");
    await page.click("button:has-text('Replay')");
    check("animation: Replay goes back to the first scene", /big picture/i.test(await page.locator(".stage h2").innerText()));
    await page.locator(".dot").nth(2).click();
    check("animation: the dots jump to a scene", (await page.locator(".cyc").count()) === 1);
    check("animation: no script errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  {
    // autoplay moves on by itself
    const { page, ctx } = await open("ANIMATION");
    await page.waitForFunction(() => /five steps/i.test(document.querySelector(".stage h2")?.textContent || ""), null, { timeout: 12000 });
    check("animation: autoplay advances to the next scene on its own", true);
    await ctx.close();
    const r = await open("ANIMATION", { reduced: true });
    await r.page.waitForTimeout(1500);
    check("animation: with 'reduce motion' it does not autoplay", /big picture/i.test(await r.page.locator(".stage h2").innerText()) && (await r.page.locator("button:has-text('Play')").count()) === 1);
    await r.ctx.close();
  }

  // ---------------- flashcards ----------------
  {
    const { page, errors, ctx } = await open("FLASHCARDS");
    check("flashcards: first card shows its front", /Term 1/.test(await page.locator(".fc .front").innerText()));
    check("flashcards: no rating buttons until the card is flipped", (await page.locator("button:has-text('Got it')").count()) === 0);
    await page.click(".fc");
    check("flashcards: flipping shows the answer and the rating buttons", (await page.locator(".fc.flip").count()) === 1 && (await page.locator("button:has-text('Got it')").count()) === 1);
    await page.click("button:has-text('Practise again')");
    check("flashcards: 'practise again' moves to the next card", /Term 2/.test(await page.locator(".fc .front").innerText()));
    for (let i = 0; i < 5; i++) { await page.click(".fc"); await page.click("button:has-text('Got it')"); }
    check("flashcards: the card marked 'practise again' comes back", /Term 1/.test(await page.locator(".fc .front").innerText()));
    check("flashcards: not completed while a card is still to learn", (await scorm(page)).values["cmi.core.lesson_status"] === "incomplete");
    await page.click(".fc"); await page.click("button:has-text('Got it')");
    const s = await scorm(page);
    check("flashcards: finishing reports completion and the first-time score (5 of 6 = 83)", s.values["cmi.core.lesson_status"] === "completed" && s.values["cmi.core.score.raw"] === "83", JSON.stringify(s.values));
    check("flashcards: no script errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------------- matching ----------------
  {
    const { page, errors, ctx } = await open("MATCHING");
    const left = (i) => page.locator(".mt > div").nth(0).locator(`button:has-text('Term ${i}')`);
    const right = (i) => page.locator(".mt > div").nth(1).locator(`button:has-text('Meaning ${i}')`);
    await left(1).click(); await right(2).click();
    check("matching: a wrong pair is counted as a mistake and shakes", /1 mistake/.test(await page.locator("p.meta").innerText()) || (await page.locator(".m.bad").count()) === 2);
    await page.waitForTimeout(700);
    for (let i = 1; i <= 5; i++) { await left(i).click(); await right(i).click(); await page.waitForTimeout(60); }
    check("matching: correct pairs lock in as matched", (await page.locator(".m.done").count()) === 10);
    const s = await scorm(page);
    check("matching: finishing reports completion and a score reduced by the mistake (5 of 6 = 83)", s.values["cmi.core.lesson_status"] === "completed" && s.values["cmi.core.score.raw"] === "83", JSON.stringify(s.values));
    check("matching: no script errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------------- explore ----------------
  {
    const { page, errors, ctx } = await open("EXPLORE");
    check("explore: shows the topics as tiles", (await page.locator(".tile").count()) === 4);
    for (let i = 0; i < 3; i++) await page.locator(".tile").nth(i).click();
    check("explore: opening a topic shows its text", /Everything about topic 3/.test(await page.locator("#panel").innerText()));
    check("explore: not completed until every topic is opened", (await scorm(page)).values["cmi.core.lesson_status"] === "incomplete" && /3 of 4/.test(await page.locator("p.meta").innerText()));
    await page.locator(".tile").nth(3).click();
    check("explore: opening the last topic completes it", (await scorm(page)).values["cmi.core.lesson_status"] === "completed" && (await page.locator(".tile.seen").count()) === 4);
    check("explore: no script errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------------- hostile text ----------------
  {
    const { page, ctx } = await open("EVIL");
    const pwned = await page.evaluate(() => window.__pwned);
    check("hostile text: nothing it contains runs", pwned === undefined);
    check("hostile text: it is shown as plain text", /<\/script>/.test(await page.locator("h1").innerText()) && (await page.locator("h1 script, #app script, img[src='x']").count()) === 0);
    await ctx.close();
  }

  // ---------------- phones ----------------
  for (const f of ["STORY", "ANIMATION", "FLASHCARDS", "MATCHING", "EXPLORE"]) {
    const { page, ctx } = await open(f, { width: 360 });
    if (f === "STORY") await page.click("button:has-text('Start the story')");
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${f}: fits a 360px-wide phone without sideways scrolling`, over <= 1, `overflow ${over}px`);
    await ctx.close();
  }
} catch (e) {
  failures++;
  console.log("FAIL - unexpected error ::", e && e.stack ? e.stack : e);
} finally {
  await browser.close();
}
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
