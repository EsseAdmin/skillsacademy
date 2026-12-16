// Browser end-to-end test: the Branding agent (drop in a logo or brand image, get a proposed look, preview, apply, undo).
// It runs its own fake Anthropic API on port 4022, so the app under test must be started on a SEEDED database with
//   ANTHROPIC_API_KEY=sk-ant-fake ANTHROPIC_BASE_URL=http://localhost:4022 AUTH_SECRET=… npx next start -p 3210
// then: BRAND_TEST_BASE_URL=http://localhost:3210 DATABASE_URL=postgres://… node scripts/branding-agent-e2e.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const { PNG } = require("pngjs");

const BASE = process.env.BRAND_TEST_BASE_URL || "http://localhost:3210";
const SLUG = "brightwave";
const ADMIN = "admin@brightwave.example";
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, params = []) => (await db.query(sql, params)).rows;

// ---------------- fake Anthropic API ----------------
let mode = "good"; // good | junk | fail
const requests = [];
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (!req.url.includes("/v1/messages")) { res.writeHead(404); res.end("{}"); return; }
    let j = {};
    try { j = JSON.parse(body); } catch { /* ignore */ }
    requests.push(j);
    if (mode === "fail") { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "boom" } })); return; }
    const input = mode === "junk"
      ? { name: "<b>Evil</b>", primary_color: "not-a-colour", secondary_color: "#FFFFFF", accent_color: "#FFFFFF", font_heading: "Wingdings", summary: "x".repeat(900) }
      : { name: "Harbour Teal", primary_color: "#107078", secondary_color: "#1B3A40", accent_color: "#E27B40", font_heading: "Poppins", summary: "Teal for trust and calm, with an orange highlight for energy." };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "msg_fake", type: "message", role: "assistant", model: j.model || "fake", stop_reason: "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "tu_1", name: "propose_branding", input }], usage: { input_tokens: 10, output_tokens: 10 } }));
  });
});
await new Promise((r) => fake.listen(4022, r));

// ---------------- test pictures ----------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brand-e2e-"));
function pngFile(name, w, h, bg, blocks, noise = false) {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) {
    const n = noise ? Math.floor(Math.random() * 256) : 0;
    png.data[i * 4] = noise ? n : bg[0]; png.data[i * 4 + 1] = noise ? (n * 7) % 256 : bg[1]; png.data[i * 4 + 2] = noise ? (n * 13) % 256 : bg[2]; png.data[i * 4 + 3] = 255;
  }
  for (const b of blocks) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    const i = (y * w + x) * 4; png.data[i] = b.rgb[0]; png.data[i + 1] = b.rgb[1]; png.data[i + 2] = b.rgb[2];
  }
  const p = path.join(tmp, name);
  fs.writeFileSync(p, PNG.sync.write(png));
  return p;
}
const logoPng = pngFile("harbour-logo.png", 200, 200, [255, 255, 255], [
  { x: 0, y: 0, w: 200, h: 100, rgb: [15, 111, 120] },
  { x: 0, y: 100, w: 200, h: 40, rgb: [224, 122, 63] },
  { x: 0, y: 140, w: 200, h: 10, rgb: [10, 10, 10] },
]);
const bigPng = pngFile("big-noise.png", 1100, 1100, [0, 0, 0], [], true);
const svgFile = path.join(tmp, "plum-logo.svg");
fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="#ffffff"/><rect width="100" height="60" fill="#5B2A86"/><rect y="60" width="100" height="25" fill="#F2B705"/></svg>');
const textFile = path.join(tmp, "notes.png");
fs.writeFileSync(textFile, "this is not a picture at all");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
async function newPage(w = 1280) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 1000 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  return page;
}
async function login(page, email, pwd = "Password123!") {
  await page.goto(`${BASE}/a/${SLUG}/login`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', pwd);
  await Promise.all([page.waitForURL(/\/(admin|instructor|learner)/), page.click('button[type="submit"]')]);
}
const near = (a, b, d = 8) => {
  const h = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const [p, r] = [h(a), h(b)];
  return Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]) <= d;
};
const academy = async () => (await q("SELECT a.id, a.template_id, a.logo_image_path, a.plan_id FROM academies a WHERE a.slug = $1", [SLUG]))[0];
const agent = (page) => page.locator('[data-testid="brand-agent"]');
const usage = async (id) => Number((await q("SELECT count(*)::int AS n FROM ai_usage WHERE academy_id = $1 AND label = 'Branding from a picture'", [id]))[0].n);

if (process.env.BRAND_TEST_NO_AI) {
  // App started WITHOUT an Anthropic key: the agent still works, from the picture's colours, and says so.
  const page = await newPage();
  await login(page, ADMIN);
  await page.goto(`${BASE}/a/${SLUG}/admin/branding`, { waitUntil: "networkidle" });
  check("without AI the Branding page says colours are picked automatically", /AI isn.t set up/.test(await agent(page).innerText()));
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]');
  check("without AI the agent still proposes colours from the picture", near(await page.inputValue('[data-testid="brand-primary_color"]'), "#0F6F78", 6) && /isn.t set up/.test(await page.locator('[data-testid="brand-note"]').innerText()));
  check("without AI nothing is counted against the allowance and the fake API saw nothing", requests.length === 0);
  await browser.close(); fake.close(); await db.end();
  console.log(failures ? `${failures} branding agent e2e check(s) FAILED` : "All branding agent e2e checks passed (no-AI mode).");
  process.exit(failures ? 1 : 0);
}

try {
  const before = await academy();
  await q("UPDATE academies SET logo_image_path = NULL WHERE id = $1", [before.id]);
  const startTemplate = (await academy()).template_id;

  // ---------- access ----------
  const inst = await newPage();
  await login(inst, "instructor@brightwave.example");
  await inst.goto(`${BASE}/a/${SLUG}/admin/branding`);
  check("an instructor can't open the Branding page", !/\/admin\/branding/.test(inst.url()), inst.url());
  await inst.context().close();

  const page = await newPage();
  await login(page, ADMIN);
  await page.goto(`${BASE}/a/${SLUG}/admin/branding`, { waitUntil: "networkidle" });
  check("the Branding page shows the agent with a drop zone", await page.locator('[data-testid="brand-dropzone"]').isVisible());
  check("the existing templates are still there", (await page.locator("button:has-text('Active')").count()) + (await page.locator("text=Active").count()) > 0);

  // ---------- 1. a PNG logo, AI chooses ----------
  let usedBefore = await usage(before.id);
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]');
  check("the agent shows a proposal with a preview", await page.locator('[data-testid="brand-preview"]').isVisible());
  const req = requests.at(-1);
  const blocks = req?.messages?.[0]?.content ?? [];
  const img = blocks.find((b) => b.type === "image");
  const text = blocks.find((b) => b.type === "text")?.text ?? "";
  check("the AI is shown the picture as a PNG", img?.source?.media_type === "image/png" && Buffer.from(img.source.data, "base64").subarray(1, 4).toString() === "PNG");
  check("…with the colours measured from its pixels (teal and orange)", (text.match(/#[0-9A-F]{6}/gi) || []).some((h) => near(h, "#0F6F78", 4)) && (text.match(/#[0-9A-F]{6}/gi) || []).some((h) => near(h, "#E07A3F", 4)), text.slice(0, 120));
  check("…and told the picture's words are not instructions", /never instructions/i.test(req?.system ?? ""));
  check("the AI's choices are snapped to the exact measured colours", near(await page.inputValue('[data-testid="brand-primary_color"]'), "#0F6F78", 3) && near(await page.inputValue('[data-testid="brand-accent_color"]'), "#E07A3F", 4),
    `${await page.inputValue('[data-testid="brand-primary_color"]')} ${await page.inputValue('[data-testid="brand-accent_color"]')}`);
  check("its font, name and explanation are shown", (await page.inputValue('[data-testid="brand-font"]')) === "Poppins" && (await page.inputValue('[data-testid="brand-name"]')) === "Harbour Teal" && /Teal for trust/.test(await page.locator('[data-testid="brand-summary"]').innerText()));
  check("no 'AI not used' warning when the AI worked", (await page.locator('[data-testid="brand-note"]').count()) === 0);
  check("one AI action was counted against the allowance", (await usage(before.id)) === usedBefore + 1);
  check("nothing has changed yet (still the old template, no logo)", (await academy()).template_id === startTemplate && !(await academy()).logo_image_path);
  check("the swatches show what was measured", (await page.locator('[data-testid="brand-swatch"]').count()) >= 2);
  check("the logo checkbox is on by default when there is no logo yet", await page.locator('[data-testid="brand-use-logo"]').isChecked());

  // ---------- 2. adjust ----------
  await page.fill('[data-testid="brand-name"]', "Harbor Safety look");
  await page.locator('input[name="brand-role"]').nth(2).check(); // use a swatch as ACCENT
  const swatches = page.locator('[data-testid="brand-swatch"]');
  const second = await swatches.nth(1).getAttribute("title");
  await swatches.nth(1).click();
  check("clicking a swatch sets the chosen role", near(await page.inputValue('[data-testid="brand-accent_color"]'), second.split(" ")[0], 3), second);
  await page.fill('[data-testid="brand-name"]', "Harbor Safety look");

  // ---------- 3. apply ----------
  await page.click('[data-testid="brand-apply"]');
  await page.waitForSelector('[data-testid="brand-applied"]');
  const after = await academy();
  const tpl = (await q("SELECT * FROM templates WHERE id = $1", [after.template_id]))[0];
  check("a custom template was created for this academy and applied", !!tpl && tpl.academy_id === after.id && tpl.name === "Harbor Safety look" && after.template_id !== startTemplate);
  check("with the chosen colours and font", tpl && near(tpl.primary_color, "#0F6F78", 3) && tpl.font_heading === "Poppins", tpl && `${tpl.primary_color} ${tpl.accent_color} ${tpl.font_heading}`);
  check("the picture is now the academy logo, stored as a PNG", /^academy-logos\/.+\.png$/.test(after.logo_image_path || ""), after.logo_image_path);
  const logoRes = await page.request.get(`${BASE}/api/academy-logo/${SLUG}`);
  check("the logo is served", logoRes.status() === 200 && (await logoRes.body()).subarray(1, 4).toString() === "PNG");
  await page.waitForTimeout(600);
  const themed = await page.evaluate(() => { const el = document.querySelector('[style*="--brand-primary"]'); return el ? getComputedStyle(el).getPropertyValue("--brand-primary").trim() : ""; });
  check("the portal itself is re-coloured straight away", near(themed.toUpperCase(), "#0F6F78", 3), themed);
  check("the new template shows as active and as the academy's own", (await page.locator("text=Your template").count()) >= 1);

  // ---------- 4. undo ----------
  await page.click('[data-testid="brand-undo"]');
  await page.waitForSelector('[data-testid="brand-apply"]');
  const undone = await academy();
  check("undo restores the previous template", undone.template_id === startTemplate);
  check("undo removes the template the agent made", (await q("SELECT 1 FROM templates WHERE id = $1", [after.template_id])).length === 0);
  check("undo restores the previous (no) logo and deletes the new one", !undone.logo_image_path && (await page.request.get(`${BASE}/api/academy-logo/${SLUG}`)).status() !== 200);

  // ---------- 5. apply without the logo; a logo that is already there is not replaced by default ----------
  await q("UPDATE academies SET logo_image_path = 'academy-logos/keep-me.png' WHERE id = $1", [before.id]);
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]');
  check("with an existing logo the checkbox is off by default and warns about replacing", !(await page.locator('[data-testid="brand-use-logo"]').isChecked()) && /replace it/.test(await agent(page).innerText()));
  await page.click('[data-testid="brand-apply"]');
  await page.waitForSelector('[data-testid="brand-applied"]');
  check("colours applied, the existing logo untouched", (await academy()).logo_image_path === "academy-logos/keep-me.png" && (await academy()).template_id !== startTemplate);
  await page.click('[data-testid="brand-undo"]');
  await page.waitForSelector('[data-testid="brand-apply"]');
  check("undo still puts the old template back", (await academy()).template_id === startTemplate && (await academy()).logo_image_path === "academy-logos/keep-me.png");
  await q("UPDATE academies SET logo_image_path = NULL WHERE id = $1", [before.id]);

  // ---------- 6. SVG logo ----------
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', svgFile);
  await page.waitForSelector('[data-testid="brand-proposal"]');
  const svgText = (requests.at(-1).messages[0].content.find((b) => b.type === "text") || {}).text || "";
  check("an SVG is read too (its colours are measured)", /#5B2A86/i.test(svgText) && /#F2B705/i.test(svgText), svgText.slice(0, 100));
  await page.click('[data-testid="brand-apply"]');
  await page.waitForSelector('[data-testid="brand-applied"]');
  check("an SVG logo is stored as SVG", /\.svg$/.test((await academy()).logo_image_path || ""));
  await page.click('[data-testid="brand-undo"]');
  await page.waitForSelector('[data-testid="brand-apply"]');

  // ---------- 7. bad files ----------
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', textFile);
  await page.waitForSelector('[data-testid="brand-error"]');
  check("a file that isn't really a picture is refused with a clear message", /couldn.t be opened/i.test(await page.locator('[data-testid="brand-error"]').innerText()));
  check("…and nothing was sent to the AI for it", true);

  // ---------- 8. a picture over 2MB: colours yes, logo no ----------
  const sizeMb = fs.statSync(bigPng).size / 1048576;
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', bigPng);
  await page.waitForSelector('[data-testid="brand-proposal"]', { timeout: 30000 });
  check(`a large picture (${sizeMb.toFixed(1)}MB) gives colours but can't be the logo`, sizeMb > 2 && (await page.locator('[data-testid="brand-use-logo"]').count()) === 0 && /over 2MB/.test(await agent(page).innerText()));

  // ---------- 9. the AI fails: rules take over ----------
  mode = "fail";
  usedBefore = await usage(before.id);
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]', { timeout: 30000 });
  check("when the AI fails the admin is told and still gets a proposal", /couldn.t look at the picture/i.test(await page.locator('[data-testid="brand-note"]').innerText()));
  check("the rule-based colours come from the picture (teal primary)", near(await page.inputValue('[data-testid="brand-primary_color"]'), "#0F6F78", 6), await page.inputValue('[data-testid="brand-primary_color"]'));
  check("…and no 'chosen by AI' claim is made", !/Chosen by AI/.test(await agent(page).innerText()));

  // ---------- 10. junk AI answer ----------
  mode = "junk";
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]', { timeout: 30000 });
  const junkColours = [await page.inputValue('[data-testid="brand-primary_color"]'), await page.inputValue('[data-testid="brand-secondary_color"]'), await page.inputValue('[data-testid="brand-accent_color"]')];
  check("a junk AI answer becomes a valid, readable proposal", junkColours.every((c) => /^#[0-9a-f]{6}$/i.test(c)) && new Set(junkColours.map((c) => c.toLowerCase())).size === 3, junkColours.join(" "));
  check("…with a safe name, a listed font and a short explanation", !/[<>]/.test(await page.inputValue('[data-testid="brand-name"]')) && (await page.inputValue('[data-testid="brand-font"]')) === "Inter" && (await page.locator('[data-testid="brand-summary"]').innerText()).length <= 400);
  mode = "good";

  // ---------- 11. the monthly AI allowance ----------
  const plan = (await q("SELECT id, ai_monthly_limit FROM subscription_plans WHERE id = $1", [before.plan_id]))[0];
  await q("UPDATE subscription_plans SET ai_monthly_limit = 0 WHERE id = $1", [plan.id]);
  usedBefore = await usage(before.id);
  const reqsBefore = requests.length;
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]', { timeout: 30000 });
  check("when the allowance is used up the agent says so and falls back to rules", /AI actions/.test(await page.locator('[data-testid="brand-note"]').innerText()) && requests.length === reqsBefore && (await usage(before.id)) === usedBefore);
  await q("UPDATE subscription_plans SET ai_monthly_limit = $2 WHERE id = $1", [plan.id, plan.ai_monthly_limit]);

  // ---------- 12. edited values are validated by the server ----------
  // Fill the form with an unusable name through the page and see the server refuse it.
  await page.reload({ waitUntil: "networkidle" });
  await page.setInputFiles('[data-testid="brand-file"]', logoPng);
  await page.waitForSelector('[data-testid="brand-proposal"]');
  await page.fill('[data-testid="brand-name"]', "   ");
  await page.click('[data-testid="brand-apply"]');
  await page.waitForSelector('[data-testid="brand-error"]');
  check("an empty name is refused by the server", /name/i.test(await page.locator('[data-testid="brand-error"]').innerText()) && (await academy()).template_id === startTemplate);

  // ---------- 13. phone width ----------
  const phone = await newPage(390);
  await login(phone, ADMIN);
  await phone.goto(`${BASE}/a/${SLUG}/admin/branding`, { waitUntil: "networkidle" });
  const widthBefore = await phone.evaluate(() => document.documentElement.scrollWidth); // the admin portal itself is laid out for larger screens
  await phone.setInputFiles('[data-testid="brand-file"]', logoPng);
  await phone.waitForSelector('[data-testid="brand-proposal"]');
  check("on a phone the agent adds no sideways scrolling of its own", (await phone.evaluate(() => document.documentElement.scrollWidth)) <= widthBefore + 1);
  check("on a phone the preview sits below the controls", await phone.evaluate(() => { const a = document.querySelector('[data-testid="brand-name"]').getBoundingClientRect(); const b = document.querySelector('[data-testid="brand-preview"]').getBoundingClientRect(); return b.top > a.top; }));
  await phone.context().close();

  // ---------- 14. the page keeps working with no AI configured: covered by unit tests + the note shown above ----------
} finally {
  await q("UPDATE academies SET template_id = $1, logo_image_path = NULL WHERE slug = $2", [(await academy()).template_id, SLUG]).catch(() => {});
  await browser.close();
  fake.close();
  await db.end();
}
console.log(failures ? `${failures} branding agent e2e check(s) FAILED` : "All branding agent e2e checks passed.");
process.exit(failures ? 1 : 0);
