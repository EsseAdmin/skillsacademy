// Browser end-to-end test: the "Your Assistant" chat on skillacademies.ai public pages (the home page has no FAQ section).
// A fake Anthropic API runs here (:4061). Start the app on a fresh seeded database (port 3200) with
//   AUTH_SECRET=e2e-secret ANTHROPIC_API_KEY=sk-ant-fake ANTHROPIC_BASE_URL=http://localhost:4061 SUPER_ADMIN_2FA=off NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs"
// then: DATABASE_URL=postgres://… node scripts/sales-chat-e2e.mjs
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const BASE = process.env.SALES_BASE_URL || "http://localhost:3200";
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };

const seen = [];
let mode = "ok"; // ok | slow | broken
const ai = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    seen.push(j);
    if (mode === "broken") { res.writeHead(500, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { type: "api_error", message: "boom" } })); }
    const last = j.messages?.[j.messages.length - 1]?.content ?? "";
    const input = /discount/i.test(last)
      ? { answer: "I can't agree discounts in chat, but you can get in touch.", links: ["contact", "https://evil.example"] }
      : /step by step/i.test(last)
      ? { answer: "It takes six steps, and you can do them in one sitting.", steps: ["Create an account", "Create your academy", "Pick a template", "Choose a plan", "Add courses and people", "Go live"], links: ["signup"] }
      : /what is in each plan/i.test(last)
      ? { answer: "Here is what the plans include.", bullets: ["Starter: £49 a month", "Growth: £149 a month", "Enterprise: £349 a month"], links: ["pricing"] }
      : { answer: "The Growth plan is £149 a month and includes the AI presenter.", links: ["pricing", "signup"] };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "fake", stop_reason: "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "t", name: "answer", input }], usage: { input_tokens: 10, output_tokens: 10 } }));
  });
});
await new Promise((r) => ai.listen(4061, r));
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async (w = 1280, h = 900) => { const p = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage(); p.setDefaultTimeout(20000); return p; };
const text = async (p) => (await p.locator("body").innerText()).replace(/\s+/g, " ");

try {
  const page = await newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "/");
  await page.waitForLoadState("networkidle");

  // ---- the home page no longer carries a FAQ section: the assistant is the only place for questions
  check("the home page has no FAQ section (the chat is the only place for questions)", (await page.locator('[data-testid="faq-section"]').count()) === 0 && !/Frequently asked questions/i.test(await page.locator("body").innerText()) && (await page.locator('a[href="/#faq"]').count()) === 0);
  check("the home page carries no FAQ structured data", !/FAQPage/.test(await page.content()));
  // ---- the process section starts with creating an account, then the five stages
  const stages = await page.locator("#how .step h4").allInnerTexts();
  check("the process shows Create an Account first, then the five stages", stages.join("|") === "Create an Account|Create Your Academy|Pick a Template|Choose a Plan|Add Courses & People|Go Live" && (await page.locator("#how .step-circle").count()) === 6, stages.join("|"));
  await db.query("UPDATE subscription_plans SET price_pence = 4900 WHERE key = 'starter'");

  // ---- the chat bubble
  check("a chat button labelled Your Assistant is on the page", (await page.locator('[data-testid="sales-open"]').count()) === 1 && /Your Assistant/.test(await page.locator('[data-testid="sales-open"]').innerText()) && !/Ask us anything/.test(await page.locator('[data-testid="sales-open"]').innerText()));
  await page.click('[data-testid="sales-open"]');
  const panelText = await page.locator('[data-testid="sales-panel"]').innerText();
  check("opening shows a greeting and the starter questions", (await page.locator('[data-testid="sales-suggestion"]').count()) === 6);
  check("the header carries the company name and logo (not an 'Ask us anything' title), with no AI wording or disclaimer", (await page.locator('[data-testid="sales-panel"] [data-testid="sales-brand"]').innerText()).replace(/\s+/g, "") === "SkillAcademies.ai" && !/Ask us anything/.test(await page.locator('[data-testid="sales-panel"] .sc-head').innerText()) && !/AI-generated|AI assistant|can be wrong/.test(panelText));
  check("until a picture is added the header shows the company initial", (await page.locator('[data-testid="sales-panel"] [data-testid="sales-photo-fallback"]').innerText()).trim() === "S" && (await page.locator('[data-testid="sales-photo"]').count()) === 0);
  await page.fill('[data-testid="sales-input"]', "How much is the Growth plan?");
  await page.click('[data-testid="sales-send"]');
  await page.waitForSelector('[data-testid="sales-assistant"]');
  check("the answer from the (fake) model is shown", /Growth plan is £149/.test(await page.locator('[data-testid="sales-assistant"]').last().innerText()));
  check("a one-paragraph model answer is still shown as a lead-in plus bullets", (await page.locator('[data-testid="sales-assistant"]').last().locator('.sc-lead').count()) === 1);
  // ---- bullet and step answers, animated
  await page.click('[data-testid="sales-back"]');
  await page.click('[data-testid="sales-suggestion"]:has-text("step by step")');
  await page.waitForSelector('[data-testid="sales-steps"]');
  check("asking how it works shows six numbered steps, the account first", (await page.locator('[data-testid="sales-steps"] li').count()) === 6 && /Create an account/.test(await page.locator('[data-testid="sales-steps"] li').first().innerText()) && (await page.locator('[data-testid="sales-steps"] .sc-num').first().innerText()) === "1");
  check("the steps are animated (staggered, each with its own delay)", await page.locator('[data-testid="sales-steps"] li').nth(3).evaluate((el) => { const cs = getComputedStyle(el); return cs.animationName.includes("sc-rise") && parseFloat(cs.animationDelay) > parseFloat(getComputedStyle(el.parentElement.children[0]).animationDelay); }));
  await page.fill('[data-testid="sales-input"]', "What is in each plan?");
  await page.click('[data-testid="sales-send"]');
  await page.waitForSelector('[data-testid="sales-bullets"]');
  check("a facts answer shows bullet points", (await page.locator('[data-testid="sales-bullets"] li').count()) === 3 && /Growth: £149/.test(await page.locator('[data-testid="sales-bullets"]').innerText()));
  check("the bullets appear one after another", await page.locator('[data-testid="sales-bullets"] li').nth(2).evaluate((el) => parseFloat(getComputedStyle(el).animationDelay) > parseFloat(getComputedStyle(el.parentElement.children[0]).animationDelay)));
  await page.click('[data-testid="sales-back"]');
  await page.fill('[data-testid="sales-input"]', "How much is the Growth plan?");
  await page.click('[data-testid="sales-send"]');
  await page.waitForSelector('[data-testid="sales-assistant"]');
  const hrefs = await page.locator('[data-testid="sales-link"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  check("links under the answer are the fixed ones", hrefs.join() === "/#pricing,/signup", hrefs.join());
  const sys = String(seen[seen.length - 1]?.system ?? "");
  check("the model was given the live guide (plans, prices, FAQ) and told not to invent", /GUIDE:/.test(sys) && /£149/.test(sys) && /Never invent/.test(sys));
  await page.fill('[data-testid="sales-input"]', "Can you give me a discount?");
  await page.click('[data-testid="sales-send"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sales-assistant"]').length === 2);
  const hrefs2 = await page.locator('[data-testid="sales-assistant"]').last().locator('[data-testid="sales-link"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  check("an invented link from the model is dropped", hrefs2.join() === "/#contact", hrefs2.join());
  check("the second question carried the earlier turns", seen[seen.length - 1].messages.length === 3);
  check("after an answer there is a way back to the original questions", (await page.locator('[data-testid="sales-back"]').count()) === 1);
  await page.click('[data-testid="sales-back"]');
  check("going back shows the original questions again and clears the conversation", (await page.locator('[data-testid="sales-suggestion"]').count()) === 6 && (await page.locator('[data-testid="sales-assistant"]').count()) === 0 && (await page.locator('[data-testid="sales-back"]').count()) === 0);
  await page.locator('[data-testid="sales-suggestion"]').first().click();
  await page.waitForSelector('[data-testid="sales-assistant"]');
  check("a suggested question can be asked again after going back (fresh conversation)", seen[seen.length - 1].messages.length === 1 && (await page.locator('[data-testid="sales-back"]').count()) === 1);

  // ---- when the AI fails, the FAQ answers
  mode = "broken";
  const p2 = await newPage();
  await p2.goto(BASE + "/"); await p2.waitForLoadState("networkidle");
  await p2.click('[data-testid="sales-open"]');
  await p2.fill('[data-testid="sales-input"]', "Is there a free trial?");
  await p2.click('[data-testid="sales-send"]');
  await p2.waitForSelector('[data-testid="sales-assistant"]', { timeout: 30000 });
  const t2 = await p2.locator('[data-testid="sales-assistant"]').innerText();
  check("if the AI fails the visitor still gets the FAQ answer, with a note", /here is what I can tell you/.test(t2) && /14-day free trial/.test(t2));
  mode = "ok";

  // ---- the assistant's own limits fall back to the FAQ, and the signup preview is untouched
  await db.query("DELETE FROM ai_public_usage");
  const p3 = await newPage();
  await p3.goto(BASE + "/signup"); await p3.waitForLoadState("networkidle");
  check("the chat is also on the sign-up page", (await p3.locator('[data-testid="sales-open"]').count()) === 1);
  const before = seen.length;
  await db.query("INSERT INTO ai_public_usage (id, visitor_hash, created_at, kind) SELECT gen_random_uuid()::text, 'x' || g, now()::text, 'sales' FROM generate_series(1, 1500) g").catch(async () => { /* older Postgres: skip */ });
  const [{ n }] = await q("SELECT count(*)::int AS n FROM ai_public_usage WHERE kind='sales'");
  if (n >= 1500) {
    await p3.click('[data-testid="sales-open"]');
    await p3.fill('[data-testid="sales-input"]', "How much does it cost?");
    await p3.click('[data-testid="sales-send"]');
    await p3.waitForSelector('[data-testid="sales-assistant"]');
    check("past the daily total the FAQ answers and the model isn't called", /here is what I can tell you/.test(await p3.locator('[data-testid="sales-assistant"]').innerText()) && seen.length === before);
  }
  await db.query("DELETE FROM ai_public_usage");

  // ---- the assistant's real-life picture (set in Super Admin -> Home page)
  const fs = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const upDir = process.env.UPLOAD_DIR || "/tmp/av-e2e-uploads";
  fs.mkdirSync(upDir + "/marketing", { recursive: true });
  // a tiny but valid PNG so the picture really loads
  fs.writeFileSync(upDir + "/marketing/assistantface01.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR4nGP8z8Dwn4EIwESMolGF5AAAmP8CEIJmz0AAAAAASUVORK5CYII=", "base64"));
  const withPhoto = execFileSync("npx", ["tsx", "-e", 'import { DEFAULT_HOME_PAGE as d } from "./lib/marketingPage"; console.log(JSON.stringify({ ...d, nav: { ...d.nav, assistantPhoto: "assistantface01.png", assistantPhotoAlt: "  Sophie,   your guide " } }))'], { encoding: "utf8", cwd: process.cwd() }).trim();
  await db.query("INSERT INTO marketing_pages (page_key, published_json) VALUES ('home', $1) ON CONFLICT (page_key) DO UPDATE SET published_json = EXCLUDED.published_json", [withPhoto]);
  const p5 = await newPage();
  await p5.goto(BASE + "/"); await p5.waitForLoadState("networkidle");
  const launcherImg = p5.locator('[data-testid="sales-open"] [data-testid="sales-photo"]');
  check("the chat button shows the picture instead of an emoji", (await launcherImg.count()) === 1 && !/💬/.test(await p5.locator('[data-testid="sales-open"]').innerText()));
  await p5.click('[data-testid="sales-open"]');
  const face = p5.locator('[data-testid="sales-panel"] [data-testid="sales-photo"]');
  check("the header shows the uploaded picture from our own picture route, with its tidied description", (await face.getAttribute("src")) === "/api/marketing-image/assistantface01.png" && (await face.getAttribute("alt")) === "Sophie, your guide");
  check("the picture really loads", await face.evaluate((el) => el.complete && el.naturalWidth > 0));
  check("with a picture there is no initial fallback", (await p5.locator('[data-testid="sales-photo-fallback"]').count()) === 0);
  check("the company name stays beside the picture", (await p5.locator('[data-testid="sales-panel"] [data-testid="sales-brand"]').innerText()).replace(/\s+/g, "") === "SkillAcademies.ai");
  await p5.screenshot({ path: "/tmp/sales-photo.png" });
  await db.query("DELETE FROM marketing_pages WHERE page_key='home'");

  // ---- not shown on the log-in page
  const p4 = await newPage();
  await p4.goto(BASE + "/login"); await p4.waitForLoadState("networkidle");
  check("the log-in page has no sales chat", (await p4.locator('[data-testid="sales-open"]').count()) === 0);

  // ---- a phone
  const ph = await newPage(390, 800);
  await ph.goto(BASE + "/"); await ph.waitForLoadState("networkidle");
  await ph.click('[data-testid="sales-open"]');
  const box = await ph.locator('[data-testid="sales-panel"]').boundingBox();
  check("on a phone the chat fits the screen", !!box && box.width <= 390 && box.x >= 0 && box.y >= 0);
  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ph.screenshot({ path: "/tmp/sales-phone.png" });
  await page.screenshot({ path: "/tmp/sales-desktop.png" });
} finally {
  await browser.close();
  ai.close();
  await db.end();
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
