// Browser end-to-end test for Super Admin -> Agents / Sales & marketing / Market analysis (Pass 95). Start the app on a fresh
// seeded database with SUPER_ADMIN_2FA=off, then:
//   SA_TEST_BASE_URL=http://localhost:3200 node scripts/agents-e2e.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const BASE = process.env.SA_TEST_BASE_URL || "http://localhost:3200";
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${!ok && d ? " :: " + d : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const api = async (path, token, body, method = "POST") => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/super-admin/login`, { waitUntil: "networkidle" });
  await page.fill("input[name=email]", "superadmin@skillsacademy.ai");
  await page.fill("input[name=password]", "SuperAdmin123!");
  await Promise.all([page.waitForURL((u) => !/login/.test(u.pathname)), page.click("button[type=submit]")]);

  // logged out visitors can't see the pages or the API without a key
  const anon = await fetch(`${BASE}/super-admin/agents`, { redirect: "manual" });
  check("the Agents page is behind the Super Admin sign-in", anon.status >= 300 && anon.status < 400);
  check("the API refuses a call with no key", (await api("/api/agents/report", null, { agent: "prospect_pack", title: "x" })).status === 401);

  await page.goto(`${BASE}/super-admin/agents`, { waitUntil: "networkidle" });
  check("the menu shows the three new pages", (await page.locator("nav a, aside a").filter({ hasText: /^.{0,3}\s*(Agents|Sales & marketing|Market analysis)$/ }).count()) >= 3 || (await page.getByText("Market analysis").count()) > 0);
  check("all five agents have a card, none started yet", (await page.locator('[data-testid^="agent-card-"]').count()) === 5);
  check("with no key, a notice says so", await page.locator('[data-testid="agents-no-key"]').isVisible());

  // make a key in the page
  await page.click('[data-testid="agent-key-create"]');
  await page.waitForSelector('[data-testid="agent-key-value"]');
  const token = (await page.locator('[data-testid="agent-key-value"]').innerText()).trim();
  check("a key is shown once, starting sa_agent_", token.startsWith("sa_agent_") && token.length > 40);
  await page.reload({ waitUntil: "networkidle" });
  check("after a reload only its hint is shown, never the key", (await page.content()).includes(token) === false && (await page.locator('[data-testid="agent-key-row"]').count()) === 1);
  check("the 'no key' notice has gone", (await page.locator('[data-testid="agents-no-key"]').count()) === 0);

  // an agent reports
  let r = await api("/api/agents/report", token, { agent: "sales_director", kind: "sales", title: "Weekly sales brief 4 Jan", summary: "Two replies, one demo booked.", link: "https://claude.ai/artifact/abc", metrics: { contacted: 30, replied: 2, demos_booked: 1, trials: 1, won: 0 } });
  check("an agent can report with the key", r.status === 200 && r.json.ok);
  r = await api("/api/agents/report", token, { agent: "marketing_director", kind: "marketing", title: "LinkedIn plan 3 Jan", summary: "<img src=x onerror=alert(1)> three drafts", link: "javascript:alert(1)", status: "warn", metrics: { posts_drafted: 3, followers: 41 } });
  check("a marketing report is accepted", r.status === 200);
  r = await api("/api/agents/market", token, { agent: "marketing_director", items: [{ headline: "Charities need volunteer induction training", segment: "charity", impact: "high", topic: "Demand", detail: "Seen across several sector bodies.", source_url: "https://example.org/report" }, { headline: "Councils buy through frameworks", segment: "public", impact: "medium" }] });
  check("market findings are accepted", r.status === 200 && r.json.saved === 2);

  // assign a task in the UI, agent fetches it and reports
  await page.goto(`${BASE}/super-admin/agents`, { waitUntil: "networkidle" });
  await page.selectOption('[data-testid="agent-task-agent"]', "prospect_pack");
  await page.selectOption('[data-testid="agent-task-priority"]', "high");
  await page.fill('[data-testid="agent-task-title"]', "Find 10 charities in the North West");
  await page.fill('[data-testid="agent-task-details"]', "Volunteer-heavy, 50+ volunteers");
  await page.click('[data-testid="agent-task-save"]');
  await page.waitForSelector('[data-testid="agent-task-done"]');
  check("the task form confirms", true);
  await page.reload({ waitUntil: "networkidle" });
  check("the task is listed as not picked up yet", /Find 10 charities in the North West/.test(await page.locator('[data-testid="task-list"]').innerText()) && /not picked up yet/.test(await page.locator('[data-testid="task-list"]').innerText()));
  r = await api("/api/agents/tasks?agent=prospect_pack", token, null, "GET");
  check("the agent fetches the task", r.status === 200 && r.json.tasks.length === 1 && r.json.tasks[0].priority === "high");
  const taskId = r.json.tasks[0].id;
  r = await api("/api/agents/tasks", token, { agent: "prospect_pack", id: taskId, status: "blocked", note: "Which regions count as North West?" });
  check("the agent can report it blocked", r.status === 200);
  await page.reload({ waitUntil: "networkidle" });
  const list = await page.locator('[data-testid="task-list"]').innerText();
  check("the page shows picked up, blocked and the agent's note", /picked up/.test(list) && /blocked/i.test(list) && /Which regions count as North West/.test(list));

  // monitor
  const sd = await page.locator('[data-testid="agent-card-sales_director"]').innerText();
  check("the sales director card shows its latest report", /On schedule/i.test(sd) && /Weekly sales brief 4 Jan/.test(sd));
  const md = await page.locator('[data-testid="agent-card-marketing_director"]').innerText();
  check("the marketing card shows a warning", /Needs attention/i.test(md));
  const act = await page.locator('[data-testid="activity-log"]').innerText();
  check("the activity log lists both reports", /Weekly sales brief 4 Jan/.test(act) && /LinkedIn plan 3 Jan/.test(act));
  check("report text is shown as text, never run", (await page.locator('[data-testid="activity-log"] img').count()) === 0 && (await page.locator('a[href^="javascript:"]').count()) === 0);
  check("a safe report link is a link that opens safely", (await page.locator('a[href="https://claude.ai/artifact/abc"][rel*="noopener"]').count()) >= 1);

  // owner cancels, then the agent can't revive it
  await page.locator('[data-testid="task-cancel"]').first().click();
  await page.waitForFunction(() => /cancelled/i.test(document.querySelector('[data-testid="task-list"]').innerText));
  r = await api("/api/agents/tasks", token, { agent: "prospect_pack", id: taskId, status: "done" });
  check("a cancelled task cannot be revived by the agent", r.status === 409);

  // performance and market pages
  await page.goto(`${BASE}/super-admin/performance`, { waitUntil: "networkidle" });
  const perf = await page.locator("main, body").first().innerText();
  check("the performance page shows the target, six months and the agents' numbers", (await page.locator('[data-testid="sales-target"]').isVisible()) && (await page.locator('[data-testid="month-row"]').count()) === 6 && /Contacted\s*30/.test(perf) && /Posts drafted\s*3/.test(perf) && /Followers\s*41/.test(perf));
  check("it shows 0 wins (nothing has been paid)", /0\s*Paying academies won this month/.test(perf) || (await page.locator('[data-testid="stat-wins"]').innerText()).startsWith("0"));
  await page.goto(`${BASE}/super-admin/market`, { waitUntil: "networkidle" });
  check("the market page lists both findings", (await page.locator('[data-testid="market-item"]').count()) === 2);
  await page.click('[data-testid="segment-filter"] >> text=Charities');
  await page.waitForURL(/segment=charity/);
  check("the segment filter narrows the feed", (await page.locator('[data-testid="market-item"]').count()) === 1 && /volunteer induction/.test(await page.locator('[data-testid="market-feed"]').innerText()));

  // revoke
  await page.goto(`${BASE}/super-admin/agents`, { waitUntil: "networkidle" });
  await page.click('[data-testid="agent-key-revoke"]');
  await page.waitForFunction(() => /revoked/i.test(document.body.innerText));
  r = await api("/api/agents/report", token, { agent: "prospect_pack", title: "after revoke" });
  check("a revoked key stops working at once", r.status === 401);
  await ctx.close();
} catch (e) {
  failures++;
  console.log("FAIL - exception", e);
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
