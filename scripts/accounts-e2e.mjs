// Browser end-to-end test: accounts. Sign in to an account, see its number and academies, open one and come back, add another academy
// (no free trial: it is billed from the start and can't be published until paid), the academy limit, password reset by email, the
// Super Admin accounts page, and the Super Admin sign-in-code email setting. A fake Stripe runs here (:4021).
//
// Start the app on a fresh seeded database (port 3200) with:
//   STRIPE_SECRET_KEY=sk_test_fake STRIPE_API_BASE_URL=http://localhost:4021 STRIPE_WEBHOOK_SECRET=whsec_fake AUTH_SECRET=e2e-secret
//   NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs" SUPER_ADMIN_2FA=off
// then: DATABASE_URL=postgres://… node scripts/accounts-e2e.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const BASE = process.env.ACCOUNTS_BASE_URL || "http://localhost:3200";
const PORT = 4021;
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };

const sessions = [];
let n = 0;
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    const p = new URLSearchParams(req.method === "GET" ? url.search : body);
    const send = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (url.pathname === "/pay") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html><body>fake checkout</body></html>"); }
    n++;
    if (url.pathname === "/v1/checkout/sessions") { sessions.push(Object.fromEntries(p)); return send({ id: "cs_fake_" + n, object: "checkout.session", url: `http://localhost:${PORT}/pay` }); }
    if (url.pathname === "/v1/customers") return send({ id: "cus_" + n, object: "customer" });
    if (url.pathname.startsWith("/v1/prices") || url.pathname.startsWith("/v1/products")) return send({ id: "price_" + n, object: "price", product: "prod_" + n, unit_amount: 1000, currency: "gbp", active: true, recurring: { interval: "month" } });
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { type: "invalid_request_error", message: "unknown " + url.pathname, code: "resource_missing" } }));
  });
});
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(); p.setDefaultTimeout(20000); return p; };
const text = async (p) => (await p.locator("body").innerText()).replace(/\s+/g, " ");
const capture = path.join(os.tmpdir(), "skillsacademy-last-email.json");

await new Promise((r) => fake.listen(PORT, r));
const errors = [];
try {
  // ---- the way in
  const pg1 = await newPage();
  pg1.on("pageerror", (e) => errors.push(String(e)));
  await pg1.goto(`${BASE}/login`);
  check("the academy log-in page links to the account sign-in", (await pg1.locator('[data-testid="account-signin-link"] a').count()) === 1);
  await pg1.goto(`${BASE}/account`);
  check("the account page needs a sign-in", pg1.url().endsWith("/account/login"));
  check("the sales chat isn't shown on account pages", (await pg1.locator('[data-testid="sales-open"]').count()) === 0);

  await pg1.fill('[data-testid="account-email"]', "admin@brightwave.example");
  await pg1.fill('[data-testid="account-password"]', "wrong-password");
  await pg1.click('[data-testid="account-login-submit"]');
  await pg1.waitForSelector('[data-testid="account-error"]');
  check("a wrong password is refused without saying which part was wrong", /don't match an account/.test(await text(pg1)));
  check("after a wrong password the email stays filled in", (await pg1.inputValue('[data-testid="account-email"]')) === "admin@brightwave.example");
  await pg1.fill('[data-testid="account-password"]', "Password123!");
  await pg1.click('[data-testid="account-login-submit"]');
  await pg1.waitForURL((u) => u.pathname === "/account");
  const [acct] = await q("SELECT * FROM accounts WHERE owner_email='admin@brightwave.example'");
  check("the dashboard shows the account number and name", (await pg1.locator('[data-testid="account-number"]').innerText()) === acct.account_number && /^SA-\d{6}$/.test(acct.account_number) && (await text(pg1)).includes(acct.name));
  check("it lists the academy with its plan and status", (await pg1.locator('[data-testid="account-academy"]').count()) === 1 && /Growth plan/.test(await text(pg1)) && (await pg1.locator('[data-testid="academy-status"]').count()) === 1);

  // ---- open an academy and come back
  await pg1.click('[data-testid="open-academy"]');
  await pg1.waitForURL(/\/a\/brightwave\/admin/);
  check("Open takes the owner into the academy as its admin", /Academy Admin/.test(await text(pg1)));
  check("a link leads back to all academies", (await pg1.locator('[data-testid="back-to-account"]').count()) === 1);
  await pg1.click('[data-testid="back-to-account"]');
  await pg1.waitForURL((u) => u.pathname === "/account");

  // ---- add another academy
  await pg1.click('[data-testid="add-academy"]');
  await pg1.waitForURL(/\/account\/new/);
  check("the add-academy page says only the first academy has a free trial", /only your first academy has a free trial/i.test(await text(pg1)));
  check("the add-academy page is the full academy wizard (language, AI/describe step, name, address, sector)", (await pg1.locator('[data-testid="language-picker"]').count()) === 1 && (await pg1.locator('input[placeholder="e.g. Brightwave Consulting"]').count()) === 1);
  await pg1.click('[data-testid="language-en"]');
  await pg1.fill('input[placeholder="e.g. Brightwave Consulting"]', "Brightwave Retail Academy");
  await pg1.click('button:has-text("Continue")');
  await pg1.click('button:has-text("Continue")');
  await pg1.locator(".tier-card").first().click();
  check("the plan step says this academy is billed from the start", (await pg1.locator('[data-testid="billed-from-start-note"]').count()) === 1 && /Billed from the start/.test(await pg1.locator(".tier-card").first().innerText()));
  await pg1.click('button:has-text("Continue")');
  // This account was made from an existing academy, so it has not accepted the Terms at registration: the wizard asks now.
  await pg1.click('[data-testid="to-terms"]');
  check("the Terms are asked for because this account hasn't accepted the current version", await pg1.locator('[data-testid="terms-box"]').isVisible());
  check("the tick box is disabled until the Terms are read", await pg1.locator('[data-testid="terms-accept"]').isDisabled());
  await pg1.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await pg1.waitForTimeout(300);
  await pg1.check('[data-testid="terms-accept"]');
  await pg1.click('[data-testid="create-academy"]');
  await pg1.waitForURL(/\/a\/brightwave-retail-academy\/admin\/billing/);
  const [added] = await q("SELECT * FROM academies WHERE slug='brightwave-retail-academy'");
  check("the new academy belongs to the account, on the plan chosen, billed from the start with no trial left", added.account_id === acct.id && added.billed_from_start === 1 && new Date(added.trial_ends_at).getTime() <= Date.now() + 5000 && !added.stripe_subscription_id);
  const [starter] = await q("SELECT id FROM subscription_plans WHERE key='starter'");
  check("…on the Starter plan", added.plan_id === starter.id);
  const [adminRow] = await q("SELECT * FROM users WHERE academy_id=$1 AND role='ACADEMY_ADMIN'", [added.id]);
  check("the owner is its admin with the same email and password", adminRow.email === "admin@brightwave.example" && adminRow.password_hash === acct.password_hash);
  check("the contact email is the owner's", added.contact_email === "admin@brightwave.example");
  check("accepting the Terms in the wizard is recorded on the account too", (await q("SELECT terms_version FROM accounts WHERE id=$1", [acct.id]))[0].terms_version === added.terms_version && !!added.terms_version);
  check("the Billing page asks for payment and shows 'Payment needed'", (await pg1.locator('[data-testid="pay-needed"]').count()) === 1 && /Payment needed/i.test(await text(pg1)) && (await pg1.locator('[data-testid="pay-banner"]').count()) === 1);

  // ---- pay: straight to Stripe checkout, no trial
  await q("UPDATE subscription_plans SET stripe_price_id='price_fake_starter', stripe_product_id='prod_fake_starter' WHERE key='starter'");
  const submit = pg1.locator('form:has(select[name="plan"]) button[type="submit"]').first();
  await submit.click();
  await pg1.waitForURL(/localhost:4021\/pay/);
  const cs = sessions[sessions.length - 1];
  check("checkout is for the academy's own subscription with no free-trial period", !!cs && cs.mode === "subscription" && !("subscription_data[trial_end]" in cs) && /brightwave-retail-academy/.test(cs["metadata[skillsacademy_slug]"] || ""), JSON.stringify(cs).slice(0, 300));

  // ---- can't be published until paid
  await pg1.goto(`${BASE}/a/brightwave-retail-academy/admin/site`);
  await pg1.locator('form:has(input[name="publish"]) button[type="submit"]').first().click();
  await pg1.waitForURL(/admin\/billing\?pay=publish/);
  check("publishing before paying sends the owner to Billing", /Pay for your plan to publish/.test(await text(pg1)) && (await q("SELECT is_published FROM academies WHERE id=$1", [added.id]))[0].is_published === 0);
  await q("UPDATE academies SET subscription_status='active' WHERE id=$1", [added.id]);
  await pg1.goto(`${BASE}/a/brightwave-retail-academy/admin/site`);
  await pg1.locator('form:has(input[name="publish"]) button[type="submit"]').first().click();
  await pg1.waitForLoadState("networkidle");
  check("once paid (active) it can be published", (await q("SELECT is_published FROM academies WHERE id=$1", [added.id]))[0].is_published === 1);

  // ---- the dashboard now lists both, and the limit
  await pg1.goto(`${BASE}/account`);
  check("the dashboard lists both academies, each with its own plan and status", (await pg1.locator('[data-testid="account-academy"]').count()) === 2 && (await pg1.locator('[data-testid="academy-status"]').allInnerTexts()).some((s) => s === "Active"));
  await q("UPDATE accounts SET academy_limit = 2 WHERE id=$1", [acct.id]);
  await pg1.goto(`${BASE}/account`);
  check("at the limit there is no add button, only a message", (await pg1.locator('[data-testid="add-academy"]').count()) === 0 && (await pg1.locator('[data-testid="limit-reached"]').count()) === 1);
  await pg1.goto(`${BASE}/account/new`);
  check("the add page sends the owner back when at the limit", pg1.url().endsWith("/account"));
  await q("UPDATE accounts SET academy_limit = NULL WHERE id=$1", [acct.id]);

  // ---- another person's academies are not reachable
  const other = await newPage();
  await other.goto(`${BASE}/account/login`);
  await other.fill('[data-testid="account-email"]', "admin@riverside.example"); await other.fill('[data-testid="account-password"]', "Password123!");
  await other.click('[data-testid="account-login-submit"]');
  await other.waitForURL((u) => u.pathname === "/account");
  check("another account sees only its own academy", (await other.locator('[data-testid="account-academy"]').count()) === 1 && !/Brightwave/.test(await text(other)));

  // ---- forgot password by email
  const fp = await newPage();
  await fp.goto(`${BASE}/account/forgot`);
  try { fs.unlinkSync(capture); } catch { /* none */ }
  await fp.fill('[data-testid="forgot-email"]', "admin@riverside.example");
  await fp.click('[data-testid="forgot-submit"]');
  await fp.waitForSelector('[data-testid="account-info"]');
  const generic = await fp.locator('[data-testid="account-info"]').innerText();
  let mail = null;
  for (let i = 0; i < 20 && !mail; i++) { try { mail = JSON.parse(fs.readFileSync(capture, "utf8")); } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const link = mail && (mail.text.match(/https?:\/\/\S+\/account\/reset\?token=[a-f0-9]{64}/) || [])[0];
  check("an email with a reset link is sent to the account owner", !!link && mail.to === "admin@riverside.example");
  await fp.fill('[data-testid="forgot-email"]', "nobody-at-all@example.org");
  await fp.click('[data-testid="forgot-submit"]');
  await fp.waitForSelector('[data-testid="account-info"]');
  check("an unknown email gets the same answer", (await fp.locator('[data-testid="account-info"]').innerText()) === generic);
  const rp = await newPage();
  await rp.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await rp.fill('[data-testid="reset-password"]', "Fresh-Password-9"); await rp.fill('[data-testid="reset-confirm"]', "Fresh-Password-9");
  await rp.click('[data-testid="reset-submit"]');
  await rp.waitForURL((u) => u.pathname === "/account");
  check("choosing a new password signs the owner in", /Riverside/.test(await text(rp)));
  await rp.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  check("the link can't be used twice", (await rp.locator('[data-testid="reset-invalid"]').count()) === 1);
  const [rvAdmin] = await q("SELECT u.password_hash, a.password_hash AS account_hash FROM users u JOIN academies ac ON ac.id=u.academy_id JOIN accounts a ON a.id=ac.account_id WHERE a.owner_email='admin@riverside.example' AND lower(u.email)='admin@riverside.example'");
  check("the owner's admin password at the academy changed with it", rvAdmin.password_hash === rvAdmin.account_hash);
  await other.goto(`${BASE}/account`);
  check("the old session was signed out by the new password", other.url().endsWith("/account/login"));
  const rvLogin = await newPage();
  await rvLogin.goto(`${BASE}/a/riverside/login`);
  await rvLogin.fill('input[name="email"]', "admin@riverside.example"); await rvLogin.fill('input[name="password"]', "Fresh-Password-9");
  await rvLogin.click('button[type="submit"]');
  await rvLogin.waitForURL(/\/a\/riverside\/admin/);
  check("the academy's own log-in accepts the new password too", true);

  // ---- switched-off account
  await q("UPDATE accounts SET is_active = 0 WHERE owner_email='admin@riverside.example'");
  await rp.goto(`${BASE}/account`);
  check("a switched-off account is signed out", rp.url().endsWith("/account/login"));
  await q("UPDATE accounts SET is_active = 1 WHERE owner_email='admin@riverside.example'");

  // ---- Super Admin
  const sa = await newPage();
  await sa.goto(`${BASE}/super-admin/login`);
  await sa.fill('input[name="email"]', "superadmin@skillsacademy.ai"); await sa.fill('input[name="password"]', "SuperAdmin123!");
  await Promise.all([sa.waitForNavigation(), sa.click('button[type="submit"]')]);
  await sa.goto(`${BASE}/super-admin/accounts`);
  check("Super Admin sees every account with its number and academy count", (await sa.locator('[data-testid="account-row"]').count()) >= 3 && /SA-\d{6}/.test(await text(sa)));
  await sa.fill('[data-testid="accounts-search"]', acct.account_number);
  await Promise.all([sa.waitForURL(/[?&]q=/), sa.keyboard.press("Enter")]);
  check("searching by account number finds it", (await sa.locator('[data-testid="account-row"]').count()) === 1 && /2 academies/.test(await text(sa)));
  await sa.goto(`${BASE}/super-admin/academies`);
  check("the academies list shows each academy's account number", (await sa.locator('[data-testid="academy-account-number"]').count()) >= 4 && new RegExp(`Account ${acct.account_number}`).test(await text(sa)) && /billed from the start/.test(await text(sa)));

  // ---- Super Admin: academies listed under each account, and deleting an account with all its academies
  await sa.goto(`${BASE}/super-admin/accounts?q=${acct.account_number}`);
  const underRows = sa.locator('[data-testid="account-row"] [data-testid="account-academy-row"]');
  const underText = (await underRows.allInnerTexts()).join(" | ");
  check("each account lists the academies under it, with plan and status", (await underRows.count()) === 2 && /Brightwave Retail Academy/.test(underText) && /Brightwave Consulting Academy/.test(underText) && /Growth plan/.test(underText) && /Starter plan/.test(underText) && /Active/.test(underText), underText);
  const [riverside] = await q("SELECT * FROM accounts WHERE owner_email='admin@riverside.example'");
  const retail = (await q("SELECT id, stripe_customer_id FROM academies WHERE slug='brightwave-retail-academy'"))[0];
  await q("UPDATE academies SET is_deleted = 1 WHERE slug='brightwave-retail-academy'"); // a deleted-but-restorable academy goes with the account too
  await sa.reload();
  check("a deleted (restorable) academy is listed too, marked as deleted", /Deleted \(can be restored/.test(await text(sa)) && (await underRows.count()) === 2);
  sa.on("dialog", (d) => d.accept());
  await sa.fill('[data-testid="account-delete-confirm"]', "SA-000000");
  await sa.click('[data-testid="account-delete-form"] button[type="submit"]');
  await sa.waitForSelector('[data-testid="account-delete-error"]');
  check("typing the wrong account number deletes nothing", /type the account number/i.test(await text(sa)) && (await q("SELECT 1 FROM accounts WHERE id=$1", [acct.id])).length === 1 && (await q("SELECT 1 FROM academies WHERE account_id=$1", [acct.id])).length === 2);
  await sa.goto(`${BASE}/super-admin/accounts?q=${acct.account_number}`);
  await sa.fill('[data-testid="account-delete-confirm"]', acct.account_number.toLowerCase());
  await sa.click('[data-testid="account-delete-form"] button[type="submit"]');
  await sa.waitForSelector('[data-testid="account-deleted"]', { timeout: 30000 });
  check("with the right number the account and its academies are deleted, and the page says how many", new RegExp(`Account ${acct.account_number} and its 2 academies were permanently deleted`).test(await text(sa)));
  check("the account row is gone", (await q("SELECT 1 FROM accounts WHERE id=$1", [acct.id])).length === 0);
  check("both academies are gone, with their people", (await q("SELECT 1 FROM academies WHERE slug IN ('brightwave','brightwave-retail-academy')")).length === 0 && (await q("SELECT 1 FROM users WHERE academy_id IN (SELECT id FROM academies WHERE account_id=$1)", [acct.id])).length === 0 && (await q("SELECT 1 FROM users WHERE email='admin@brightwave.example'")).length === 0);
  check("the academy had a Stripe customer on record and the billing-stop step let the deletion go ahead", !!retail.stripe_customer_id);
  check("another account and its academy are untouched", (await q("SELECT 1 FROM accounts WHERE id=$1", [riverside.id])).length === 1 && (await q("SELECT 1 FROM academies WHERE slug='riverside'")).length === 1);
  await pg1.goto(`${BASE}/account`);
  check("the deleted owner's account sign-in no longer works", pg1.url().endsWith("/account/login"));
  const gone = await pg1.goto(`${BASE}/a/brightwave`);
  check("the academy's public page is gone (404)", gone.status() === 404);
  await sa.goto(`${BASE}/super-admin/accounts`);
  check("the list no longer shows the account", !(await text(sa)).includes(acct.account_number));

  // ---- the Super Admin sign-in code email
  await sa.goto(`${BASE}/super-admin/settings`);
  check("Settings shows the sign-in code goes to profaramini@gmail.com", (await sa.locator('[data-testid="sa-code-email-current"]').innerText()) === "profaramini@gmail.com");
  await sa.fill('[data-testid="sa-code-email-new"]', "someone.else@example.org");
  await sa.fill('[data-testid="sa-code-email-password"]', "not-the-password");
  await sa.click('[data-testid="sa-code-email-save"]');
  await sa.waitForSelector('[data-testid="sa-code-email-error"]');
  check("a wrong password can't change it", /isn't your current password/.test(await text(sa)) && (await q("SELECT value FROM platform_settings WHERE key='super_admin_code_email'"))[0].value === "profaramini@gmail.com");
  await sa.fill('[data-testid="sa-code-email-new"]', "not an email");
  await sa.fill('[data-testid="sa-code-email-password"]', "SuperAdmin123!");
  await sa.evaluate(() => document.querySelector('[data-testid="sa-code-email-new"]').setAttribute("type", "text"));
  await sa.click('[data-testid="sa-code-email-save"]');
  await sa.waitForFunction(() => /valid email/.test(document.body.innerText));
  check("a malformed address is refused", /valid email/.test(await text(sa)));
  await sa.fill('[data-testid="sa-code-email-new"]', "Owner.Two@example.org");
  await sa.fill('[data-testid="sa-code-email-password"]', "SuperAdmin123!");
  await sa.click('[data-testid="sa-code-email-save"]');
  await sa.waitForSelector('[data-testid="sa-code-email-done"]');
  check("with the right password it is saved (lower-cased)", (await q("SELECT value FROM platform_settings WHERE key='super_admin_code_email'"))[0].value === "owner.two@example.org");
  await q("UPDATE platform_settings SET value='profaramini@gmail.com' WHERE key='super_admin_code_email'");

  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 200));
  await pg1.screenshot({ path: "/tmp/account-dashboard.png" });
} finally {
  await browser.close();
  fake.close();
  await db.end();
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
