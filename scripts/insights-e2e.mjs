// Browser end-to-end test for pass 96: the Learning insights agent. It runs its own fake Anthropic API on port 4020, so the app under
// test must be started on a database that already holds the unit-test fixture (see scripts/insights-test.ts) with
//   ANTHROPIC_API_KEY=sk-ant-fake ANTHROPIC_BASE_URL=http://localhost:4020 NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs" npx next start -p 3200
// then: INSIGHTS_TEST_BASE_URL=http://localhost:3200 DATABASE_URL=postgres://… node scripts/insights-e2e.mjs
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");

const BASE = process.env.INSIGHTS_TEST_BASE_URL || "http://localhost:3200";
const SLUG = "brightwave";
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${!ok && d ? " :: " + d : ""}`); };
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

// ---- fake Anthropic ----
let mode = "good"; // good | junk | fail
const prompts = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    const text = JSON.stringify(j.messages || []);
    prompts.push(text);
    if (mode === "fail") { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "boom" } })); return; }
    let input;
    if (mode === "junk") input = { summary: "", suggestions: [] };
    else {
      const user = (j.messages?.[0]?.content || "");
      const signals = JSON.parse(/<signals>\n([\s\S]*?)\n<\/signals>/.exec(user)[1]);
      const course = signals.courses.find((c) => c.stalled > 0);
      const mod = signals.modules.find((m) => m.reasons.includes("drop_off"));
      input = {
        summary: "Most learners stall at the hard part of the course; fix that first and remind the quiet ones.",
        suggestions: [
          { title: `Remind the learners who went quiet on ${course.title}`, area: "engagement", priority: "high", evidence: `${course.stalled} of ${course.enrolled} have been quiet for 14+ days.`, suggestion: "Send a short reminder with one clear next step.", expected_effect: "Some come back without new content.", action_type: "nudge", action_course_id: course.id, action_subject: "Ready to pick up where you left off?", action_body: "You're a few minutes from your next step. Log in and carry on; your progress is saved." },
          { title: `Learners drop off at ${mod.title}`, area: "quality", priority: "high", evidence: `Only ${mod.completionPct}% finish it.`, suggestion: "Split it into shorter parts with an example.", expected_effect: "More learners reach the end.", action_type: "improve_module", action_module_id: mod.id, action_request: `Split "${mod.title}" into two shorter parts with a worked example.` },
          { title: "Mark the waiting assignment", area: "interaction", priority: "medium", evidence: "1 assignment has waited over a week.", suggestion: "Set a weekly marking slot.", expected_effect: "Faster feedback keeps learners going.", action_type: "none" },
        ],
      };
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "msg_fake", type: "message", role: "assistant", model: "fake", content: [{ type: "tool_use", id: "tu_1", name: "write_learning_insights", input }], stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 400 } }));
  });
});
await new Promise((r) => server.listen(4020, r));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(); p.setDefaultTimeout(20000); return p; };
async function login(page, email, slug = SLUG) {
  await page.goto(`${BASE}/a/${slug}/login`, { waitUntil: "networkidle" });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', "Password123!");
  await Promise.all([page.waitForURL(/\/(admin|instructor|learner)/), page.click('form button[type="submit"]')]);
}
const INS = `${BASE}/a/${SLUG}/admin/insights`;

try {
  // ---- access ----
  const anon = await newPage();
  await anon.goto(INS);
  check("the page needs a login", /\/login/.test(anon.url()), anon.url());
  const inst = await newPage();
  await login(inst, "instructor@brightwave.example");
  await inst.goto(INS);
  check("an instructor can't open it", !/\/admin\/insights/.test(inst.url()) || (await inst.locator('[data-testid="insights-run"]').count()) === 0, inst.url());
  const other = await newPage();
  await login(other, "admin@riverside.example", "riverside");
  await other.goto(INS);
  check("another academy's admin can't open it", !/\/a\/brightwave\/admin\/insights/.test(other.url()) || (await other.locator('[data-testid="insights-run"]').count()) === 0, other.url());

  // ---- first look ----
  const ad = await newPage();
  await login(ad, "admin@brightwave.example");
  await ad.goto(`${BASE}/a/${SLUG}/admin`, { waitUntil: "networkidle" });
  check("Learning insights is in the admin menu", (await ad.locator(`a[href="/a/${SLUG}/admin/insights"]`).count()) >= 1);
  await ad.goto(INS, { waitUntil: "networkidle" });
  check("it starts empty, with a clear first step", await ad.locator('[data-testid="insights-empty"]').isVisible());
  check("the privacy promise is on the page", /never sees learner names or email addresses/.test(await ad.locator('[data-testid="insights-privacy"]').innerText()));
  const left0 = Number(await ad.locator('[data-testid="insights-ai-left"]').innerText());
  check("the AI allowance is shown", left0 > 0, String(left0));

  // ---- an AI run ----
  await ad.click('[data-testid="insights-run"]');
  await ad.waitForSelector('[data-testid="insights-list"]');
  check("the report says it is AI-written", /AI analysis/.test(await ad.locator('[data-testid="insights-meta"]').innerText()));
  check("the AI's summary is shown", /stall at the hard part/.test(await ad.locator('[data-testid="insights-summary"]').innerText()));
  const cards = await ad.locator('[data-testid="insight-card"]').allInnerTexts();
  check("the three suggestions are listed, high priority first", cards.length === 3 && /high priority/i.test(cards[0]) && /medium priority/i.test(cards[2]), String(cards.length));
  check("each suggestion shows the numbers behind it", cards[0].includes("The numbers:") && cards[1].includes("Only"));
  check("the active-learner tile reflects the data", Number(await ad.locator('[data-testid="tile-active"] div').first().innerText()) >= 1);
  const usage = await q("SELECT source, input_tokens, output_tokens FROM ai_usage WHERE academy_id = (SELECT id FROM academies WHERE slug=$1) AND source='insights'", [SLUG]);
  check("the run used exactly one AI action, with its tokens recorded", usage.length === 1 && usage[0].input_tokens === 1200);
  await ad.reload({ waitUntil: "networkidle" });
  check("the allowance shown went down by one", Number(await ad.locator('[data-testid="insights-ai-left"]').innerText()) === left0 - 1);
  check("what the model was sent holds no learner name, email or address", prompts.length === 1 && !/Secret Person|secret-ins\.example|@brightwave\.example/.test(prompts[0]));
  const report = (await q("SELECT id FROM insight_reports ORDER BY created_at DESC LIMIT 1"))[0].id;

  // ---- action 1: the reminder email, drafted not sent ----
  await ad.click('[data-testid="action-nudge"]');
  await ad.waitForURL(/\/admin\/messages/);
  check("the reminder opens in Email learners with a note that it is a draft", await ad.locator('[data-testid="insight-draft-note"]').isVisible());
  check("the audience is the learners who went quiet on that course", /gone quiet/.test(await ad.locator('[data-testid="audience"] option:checked').innerText()));
  check("the subject and message are filled in for the admin to edit", (await ad.inputValue('[data-testid="subject"]')) === "Ready to pick up where you left off?" && /progress is saved/.test(await ad.inputValue('[data-testid="body"]')));
  await ad.waitForFunction(() => /learners? will receive this/.test(document.querySelector('[data-testid="audience-count"]').innerText));
  const countText = await ad.locator('[data-testid="audience-count"]').innerText();
  check("it shows how many learners it would reach before anything is sent", /\d+ learners? will receive this/.test(countText), countText);
  check("nothing was sent", (await q("SELECT count(*)::int AS n FROM learner_messages"))[0].n === 0);

  // ---- action 2: the Content agent request ----
  await ad.goto(INS, { waitUntil: "networkidle" });
  await ad.click('[data-testid="action-improve"]');
  await ad.waitForURL(/\/admin\/content-agent/);
  check("the Content agent opens with the request written for the admin to read", /Split "Ins Hard part" into two shorter parts/.test(await ad.inputValue('[data-testid="agent-prompt"]')));
  check("and the course is selected", (await ad.locator('[data-testid="agent-course"] option:checked').innerText()).includes("Insights course"));
  check("no draft was created yet", (await q("SELECT count(*)::int AS n FROM ai_drafts"))[0].n === 0);

  // ---- tampered addresses ----
  await other.goto(`${BASE}/a/riverside/admin/messages?insight=${report}&n=0`, { waitUntil: "networkidle" });
  check("another academy can't load this report's draft by its id", (await other.locator('[data-testid="insight-draft-note"]').count()) === 0);
  await ad.goto(`${BASE}/a/${SLUG}/admin/messages?insight=nope&n=99`, { waitUntil: "networkidle" });
  check("a made-up report id or number just shows the normal page", (await ad.locator('[data-testid="insight-draft-note"]').count()) === 0 && (await ad.locator('[data-testid="message-form"]').count()) === 1);
  await ad.goto(`${INS}?report=${report}`, { waitUntil: "networkidle" });
  await other.goto(`${BASE}/a/riverside/admin/insights?report=${report}`, { waitUntil: "networkidle" });
  check("another academy asking for this report id sees its own page, not this report", (await other.locator('[data-testid="insight-card"]').count()) === 0);

  // ---- a double click does not spend a second action ----
  await ad.goto(INS, { waitUntil: "networkidle" });
  await ad.click('[data-testid="insights-run"]');
  await ad.waitForSelector('[data-testid="insights-list"]');
  check("running it again within a minute reuses the report", (await q("SELECT count(*)::int AS n FROM ai_usage WHERE source='insights'"))[0].n === 1 && (await q("SELECT count(*)::int AS n FROM insight_reports"))[0].n === 1);

  // ---- the AI fails: a rule-based report still arrives ----
  await db.query("UPDATE insight_reports SET created_at = to_char(now() - interval '1 day', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')");
  mode = "fail";
  await ad.goto(INS, { waitUntil: "networkidle" });
  await ad.click('[data-testid="insights-run"]');
  await ad.waitForSelector('[data-testid="insights-note"]');
  check("when the AI is down the admin is told and gets the rule-based analysis", /rule-based/.test(await ad.locator('[data-testid="insights-note"]').innerText()) && /Rule-based analysis/.test(await ad.locator('[data-testid="insights-meta"]').innerText()));
  check("the rule-based report still has suggestions with the same actions", (await ad.locator('[data-testid="insight-card"]').count()) >= 3 && (await ad.locator('[data-testid="action-nudge"]').count()) >= 1);

  // ---- nothing usable from the AI ----
  await db.query("UPDATE insight_reports SET created_at = to_char(now() - interval '1 day', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')");
  mode = "junk";
  await ad.goto(INS, { waitUntil: "networkidle" });
  await ad.click('[data-testid="insights-run"]');
  await ad.waitForSelector('[data-testid="insights-note"]');
  check("an unusable AI answer also gives the rule-based analysis", /Rule-based analysis/.test(await ad.locator('[data-testid="insights-meta"]').innerText()));

  // ---- the monthly allowance is spent ----
  mode = "good";
  await db.query("UPDATE insight_reports SET created_at = to_char(now() - interval '1 day', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')");
  await db.query("UPDATE academies SET ai_limit_override = 0 WHERE slug = $1", [SLUG]);
  const before = prompts.length;
  await ad.goto(INS, { waitUntil: "networkidle" });
  await ad.click('[data-testid="insights-run"]');
  await ad.waitForSelector('[data-testid="insights-note"]');
  check("with no allowance left the admin is told so and still gets the rule-based analysis", /used its AI allowance/.test(await ad.locator('[data-testid="insights-note"]').innerText()) && /Rule-based analysis/.test(await ad.locator('[data-testid="insights-meta"]').innerText()));
  check("the model was not called when the allowance was spent", prompts.length === before);
  check("earlier analyses are listed", (await ad.locator('[data-testid="insights-history"] li').count()) >= 2);
  await db.query("UPDATE academies SET ai_limit_override = NULL WHERE slug = $1", [SLUG]);
} catch (e) {
  failures++;
  console.log("FAIL - exception", e);
} finally {
  await browser.close();
  server.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
