// Super Admin sets the monthly AI allowance for one academy (existing academies included); the academy sees it straight away.
//   app on port 3200 (SUPER_ADMIN_2FA=off), fresh seeded database:  node scripts/ai-limit-e2e.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const BASE = process.env.AI_LIMIT_BASE_URL || "http://localhost:3200";
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
try {
  const sa = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  sa.setDefaultTimeout(15000);
  await sa.goto(`${BASE}/super-admin/login`);
  await sa.fill('input[name="email"]', "superadmin@skillsacademy.ai");
  await sa.fill('input[name="password"]', "SuperAdmin123!");
  await Promise.all([sa.waitForNavigation(), sa.click('button[type="submit"]')]);
  await sa.goto(`${BASE}/super-admin/academies`);
  const card = sa.locator(".app-card", { hasText: "skillsacademy.ai/a/brightwave" }).first();
  const used = async () => (await card.innerText()).match(/AI (\d+)\/(\d+) this month( \(custom\))?/);
  const before = await used();
  check("the academy card shows its AI usage and allowance", !!before, before?.[0]);
  const set = async (v) => { await card.locator('[data-testid="ai-limit-input"]').fill(v); await Promise.all([sa.waitForLoadState("networkidle"), card.locator('[data-testid="ai-limit-save"]').click()]); await sa.waitForTimeout(600); };
  await set("1,200");
  const after = await used();
  check("the Super Admin can set a higher allowance for the academy", after && after[2] === "1200" && !!after[3], after?.[0]);
  check("the input keeps the custom value", (await card.locator('[data-testid="ai-limit-input"]').inputValue()) === "1200");
  const other = sa.locator(".app-card", { hasText: "skillsacademy.ai/a/riverside" }).first();
  const otherLimit = (await other.innerText()).match(/AI (\d+)\/(\d+) this month( \(custom\))?/);
  check("other academies keep the plan's allowance", otherLimit && !otherLimit[3] && otherLimit[2] !== "1200", otherLimit?.[0]);
  // the academy admin sees it
  const admin = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  admin.setDefaultTimeout(15000);
  await admin.goto(`${BASE}/a/brightwave/login`);
  await admin.fill('input[name="email"]', "admin@brightwave.example");
  await admin.fill('input[name="password"]', "Password123!");
  await Promise.all([admin.waitForURL(/\/admin/), admin.click('button[type="submit"]')]);
  await admin.goto(`${BASE}/a/brightwave/admin/content-agent`);
  check("the academy's content agent page shows the new allowance", /of\s*1200\s*AI actions used/.test((await admin.locator("body").innerText()).replace(/\s+/g, " ")) || /1200/.test(await admin.locator("body").innerText()));
  // junk is refused with a message
  await set("lots");
  check("a non-number is refused with a message and nothing changes", (await sa.locator('[data-testid="ai-limit-error"]').count()) === 1 && (await (await sa.locator(".app-card", { hasText: "skillsacademy.ai/a/brightwave" }).first().innerText()).includes("/1200 this month")));
  await sa.goto(`${BASE}/super-admin/academies`);
  const card2 = sa.locator(".app-card", { hasText: "skillsacademy.ai/a/brightwave" }).first();
  await card2.locator('[data-testid="ai-limit-input"]').fill("");
  await Promise.all([sa.waitForLoadState("networkidle"), card2.locator('[data-testid="ai-limit-save"]').click()]);
  await sa.waitForTimeout(600);
  const back = (await card2.innerText()).match(/AI (\d+)\/(\d+) this month( \(custom\))?/);
  check("blank goes back to the plan's allowance", back && !back[3] && back[2] === before[2], back?.[0]);
} catch (e) { failures++; console.log("FAIL - unexpected error ::", e.stack || e); }
await browser.close();
console.log(failures ? `\n${failures} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
