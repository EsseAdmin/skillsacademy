// Browser end-to-end test: the script Content-Security-Policy. Start the app on a SEEDED database (production build), then:
//   CSP_TEST_BASE_URL=http://localhost:3055 CHROMIUM_PATH=… node scripts/csp-e2e.mjs
// It checks that each page response has its own nonce, that the nonce is on the page's scripts, that the browser reports no
// policy violation and the page still comes alive (signed-in pages included), and that a script slipped into a page is refused.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const BASE = process.env.CSP_TEST_BASE_URL || "http://localhost:3055";
const SLUG = process.env.CSP_TEST_SLUG || "brightwave";
const ADMIN = process.env.CSP_TEST_ADMIN || "admin@brightwave.example";
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const violations = [];
page.on("console", (m) => { if (/content security policy|violates the following/i.test(m.text())) violations.push(m.text().slice(0, 160)); });
page.on("pageerror", (e) => { if (/content security policy/i.test(String(e))) violations.push(String(e).slice(0, 160)); });

// ---- headers and nonces over plain HTTP ----
const get = async (path) => { const r = await fetch(`${BASE}${path}`, { redirect: "manual" }); return { r, html: await r.text() }; };
const nonceOf = (csp) => /'nonce-([^']+)'/.exec(csp || "")?.[1];
for (const path of ["/", "/login", "/signup", `/a/${SLUG}`, `/a/${SLUG}/login`, "/nope-not-a-page"]) {
  const { r, html } = await get(path);
  const csp = r.headers.get("content-security-policy") || "";
  const nonce = nonceOf(csp);
  const tags = html.match(/<script\b[^>]*>/g) || [];
  check(`${path}: script policy with a nonce`, /script-src [^;]*'strict-dynamic'/.test(csp) && !!nonce && !/unsafe-inline|unsafe-eval/.test(csp), csp.slice(0, 120));
  check(`${path}: every <script> carries that nonce`, tags.length > 0 && tags.every((t) => t.includes(`nonce="${nonce}"`)), `${tags.length} scripts`);
  check(`${path}: no inline event-handler attributes`, !/\son(click|load|error|mouseover|submit|change)=/i.test(html));
}
const a = nonceOf((await get("/login")).r.headers.get("content-security-policy"));
const b = nonceOf((await get("/login")).r.headers.get("content-security-policy"));
check("a new nonce for every request", !!a && !!b && a !== b);

// ---- the browser runs the pages without a violation ----
await page.goto(`${BASE}/signup`, { waitUntil: "networkidle" });
check("sign-up page comes alive (the wizard accepts typing)", await page.locator("input:not([type=hidden])").first().isVisible());
check("sign-up page: no policy violation", violations.length === 0, violations.join(" | "));

await page.goto(`${BASE}/a/${SLUG}/login`, { waitUntil: "networkidle" });
await page.fill('input[name="email"]', ADMIN);
await page.fill('input[name="password"]', "Password123!");
await Promise.all([page.waitForURL(/\/admin/), page.click('button[type="submit"]')]);
await page.waitForLoadState("networkidle");
check("signed-in admin page loads", /\/admin/.test(page.url()), page.url());
// A client-side navigation proves React hydrated under the policy (the link is followed without a full page load).
await page.evaluate(() => { window.__csp_marker = 1; });
const link = page.locator('a[href*="/admin/courses"]').first();
if (await link.count()) {
  await link.click();
  await page.waitForURL(/\/admin\/courses/);
  check("client-side navigation works (React is running)", await page.evaluate(() => window.__csp_marker === 1));
}
check("signed-in pages: no policy violation", violations.length === 0, violations.join(" | "));

// ---- a script slipped into the page's HTML is refused ----
// The server's page is rewritten on the way to the browser to carry an inline script and an inline onclick, the way an HTML
// injection bug would, and neither has the nonce. (A script created by the page's own trusted code is allowed by 'strict-dynamic',
// so the test has to put the markup in the HTML itself.)
violations.length = 0;
const evil = await ctx.newPage();
evil.on("console", (m) => { if (/content security policy|violates the following/i.test(m.text())) violations.push(m.text().slice(0, 160)); });
await evil.route(`${BASE}/login`, async (route) => {
  const res = await route.fetch();
  const html = (await res.text()).replace("</body>", '<script>window.__injected = true</script><button id="evil" onclick="window.__handler = true">x</button></body>');
  await route.fulfill({ response: res, body: html });
});
await evil.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await evil.click("#evil", { force: true }).catch(() => {});
await evil.waitForTimeout(300);
check("the page itself still comes alive", await evil.locator('input[name="slug"]').isVisible());
check("an inline script added to the page without the nonce does not run", (await evil.evaluate(() => window.__injected)) !== true);
check("an inline onclick attribute does not run", (await evil.evaluate(() => window.__handler)) !== true);
check("the refusals were reported as policy violations", violations.length >= 1, violations.join(" | "));

await browser.close();
console.log(failures ? `${failures} CSP e2e check(s) FAILED` : "All CSP e2e checks passed.");
process.exit(failures ? 1 : 0);
