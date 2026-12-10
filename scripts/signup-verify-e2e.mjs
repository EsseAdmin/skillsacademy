// Browser end-to-end test for step 4 of creating an academy: telephone number, postal address, and the emailed 6-digit code that
// must be entered before an academy can be created. Start the app with:
//   SIGNUP_CODE_WITHOUT_MAIL=1 (and no RESEND_API_KEY) AUTH_SECRET=… npx next start -p 3191
// then: SIGNUP_TEST_BASE_URL=http://localhost:3191 DATABASE_URL=postgres://… node scripts/signup-verify-e2e.mjs
import { createRequire } from "node:module";
import { waitForCode, fillContactDetails, verifyEmailWithCode } from "./helpers/signup-account.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");

const BASE = process.env.SIGNUP_TEST_BASE_URL || "http://localhost:3191";
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.setDefaultTimeout(15000);

const stamp = Date.now();
const EMAIL = `verify-${stamp}@gmail.com`;
const OTHER = `other-${stamp}@gmail.com`;
const ORG = `Verify Test Org ${stamp}`;
const bypassCooldown = () => db.query("UPDATE signup_email_codes SET created_at = $1", [new Date(Date.now() - 120000).toISOString()]);
const msg = async () => ((await page.locator('[data-testid="email-msg"]').count()) ? await page.locator('[data-testid="email-msg"]').innerText() : "");
const setValue = (selector, value) =>
  page.locator(selector).evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
async function readTermsAndTick() {
  await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(250);
  if (!(await page.locator('[data-testid="terms-accept"]').isChecked())) await page.check('[data-testid="terms-accept"]');
}
const academyCount = async () => (await q("SELECT count(*)::int AS n FROM academies WHERE name = $1", [ORG]))[0].n;

try {
  await page.goto(`${BASE}/signup`, { waitUntil: "networkidle" });
  await page.fill('input[placeholder="e.g. Brightwave Consulting"]', ORG);
  await page.click('button:has-text("Continue")');
  await page.click('button:has-text("Continue")');
  await page.locator(".tier-card").first().click();
  await page.click('button:has-text("Continue")');

  // ----- the new fields are on step 4 -----
  check("step 4 has a telephone field", await page.locator('input[name="phone"]').isVisible());
  check("step 4 has the five address fields", (await Promise.all(["addressLine1", "addressLine2", "addressTown", "addressPostcode", "addressCountry"].map((n) => page.locator(`input[name="${n}"]`).isVisible()))).every(Boolean));
  check("telephone, address line 1, town, postcode and country are required; line 2 is optional", (await Promise.all(["phone", "addressLine1", "addressTown", "addressPostcode", "addressCountry"].map((n) => page.locator(`input[name="${n}"]`).getAttribute("required")))).every((v) => v !== null) && (await page.locator('input[name="addressLine2"]').getAttribute("required")) === null);

  await page.fill('input[name="adminName"]', "Verify Admin");
  await page.fill('input[name="adminEmail"]', EMAIL);
  await fillContactDetails(page);
  await page.fill('input[name="password"]', "TestPass123!");

  // ----- unverified: Continue is refused -----
  await page.click('[data-testid="to-terms"]');
  check("Continue is refused until the email is verified", await page.locator('input[name="adminName"]').isVisible() && !(await page.locator('[data-testid="terms-box"]').isVisible()));
  check("…with a message saying why", /verify your email/i.test(await msg()));
  check("no code box before a code is sent", (await page.locator('[data-testid="code-input"]').count()) === 0);

  // ----- send a code, then wrong codes -----
  const since = Date.now();
  await page.click('[data-testid="send-code"]');
  const real = await waitForCode(EMAIL, since);
  await page.waitForSelector('[data-testid="code-input"]');
  check("a code is emailed and the code box appears", /\d{6}/.test(real) && /6-digit code to/.test(await msg()));
  const rows = await q("SELECT code_hash FROM signup_email_codes ORDER BY created_at DESC LIMIT 1");
  check("the code is stored only as a hash", rows.length === 1 && !rows[0].code_hash.includes(real) && rows[0].code_hash.length === 64);
  const wrong = real === "000000" ? "111111" : "000000";
  await page.fill('[data-testid="code-input"]', wrong);
  await page.click('[data-testid="verify-code"]');
  await page.waitForFunction(() => /isn.t right/.test(document.querySelector('[data-testid="email-msg"]')?.textContent || ""));
  check("a wrong code is refused and says how many tries are left", /4 tries left/.test(await msg()));
  check("still not verified", (await page.locator('[data-testid="email-verified"]').count()) === 0);
  await page.click('[data-testid="send-code"]');
  await page.waitForFunction(() => /wait a few seconds/.test(document.querySelector('[data-testid="email-msg"]')?.textContent || ""));
  check("asking for another code straight away is held back", /wait a few seconds/.test(await msg()));

  // use up the tries
  for (let i = 0; i < 4; i++) {
    await page.fill('[data-testid="code-input"]', wrong);
    await page.click('[data-testid="verify-code"]');
    await page.waitForTimeout(400);
  }
  check("five wrong codes cancel the code", /too many wrong codes/i.test(await msg()));
  await page.fill('[data-testid="code-input"]', real);
  await page.click('[data-testid="verify-code"]');
  await page.waitForTimeout(500);
  check("even the right code no longer works after that", (await page.locator('[data-testid="email-verified"]').count()) === 0 && /ask for a new one/i.test(await msg()));

  // ----- an expired code -----
  await bypassCooldown();
  const since2 = Date.now();
  await page.click('[data-testid="send-code"]');
  const code2 = await waitForCode(EMAIL, since2);
  await db.query("UPDATE signup_email_codes SET expires_at = $1 WHERE consumed_at IS NULL", [new Date(Date.now() - 1000).toISOString()]);
  await page.fill('[data-testid="code-input"]', code2);
  await page.click('[data-testid="verify-code"]');
  await page.waitForFunction(() => /expired/.test(document.querySelector('[data-testid="email-msg"]')?.textContent || ""));
  check("an expired code is refused", /expired/.test(await msg()));

  // ----- a good code -----
  await bypassCooldown();
  await verifyEmailWithCode(page, EMAIL);
  check("the right code verifies the email", (await page.locator('[data-testid="email-verified"]').count()) === 1);
  check("the code box goes away once verified", (await page.locator('[data-testid="code-input"]').count()) === 0);

  // ----- changing the address drops the verification -----
  await page.fill('input[name="adminEmail"]', OTHER);
  check("editing the email removes the verification", (await page.locator('[data-testid="email-verified"]').count()) === 0 && (await page.locator('input[name="emailProof"]').count()) === 0);
  await page.click('[data-testid="to-terms"]');
  check("…and Continue is refused again", await page.locator('input[name="adminName"]').isVisible());
  await page.fill('input[name="adminEmail"]', EMAIL);
  check("going back to the verified address keeps it verified", (await page.locator('[data-testid="email-verified"]').count()) === 1);

  // ----- on to the terms -----
  await page.click('[data-testid="to-terms"]');
  check("with a verified email Continue shows step 5", await page.locator('[data-testid="terms-box"]').isVisible());
  await readTermsAndTick();

  // ----- the server checks the contact details even if the browser's checks are bypassed -----
  const noValidate = () => page.locator("form").evaluate((f) => { f.noValidate = true; });
  await noValidate();
  await setValue('input[name="phone"]', "call me maybe");
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => /telephone number/i.test(document.body.innerText), null, { timeout: 15000 });
  check("a bad telephone number is refused by the server", /telephone number can only contain/i.test(await page.locator("body").innerText()) && (await academyCount()) === 0);
  await setValue('input[name="phone"]', "+44 20 7946 0000");
  await setValue('input[name="addressTown"]', "");
  await readTermsAndTick();
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => /town or city/i.test(document.body.innerText), null, { timeout: 15000 });
  check("a missing town is refused by the server", (await academyCount()) === 0);
  await setValue('input[name="addressTown"]', "London");

  // ----- the server refuses creation without a proof -----
  await page.locator('input[name="emailProof"]').evaluate((el) => { el.value = ""; }); // blank it in the page only (React still holds the real value)
  await readTermsAndTick();
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="send-code"]', { timeout: 15000 }).catch(async () => { console.log("DEBUG:", (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(-600)); });
  check("a submission with no email proof is refused and sends the person back to step 4", /verify your email again/i.test(await msg()) && (await page.locator('input[name="adminName"]').isVisible()) && (await academyCount()) === 0);

  // ----- a proof for another address is refused -----
  await bypassCooldown();
  await verifyEmailWithCode(page, EMAIL);
  const proofA = await page.locator('input[name="emailProof"]').getAttribute("value");
  await page.click('[data-testid="to-terms"]');
  await readTermsAndTick();
  await noValidate();
  await setValue('input[name="adminEmail"]', OTHER); // verification drops, so the proof input is removed
  await page.locator("form").evaluate((f, v) => { const i = document.createElement("input"); i.type = "hidden"; i.name = "emailProof"; i.value = v; f.appendChild(i); }, proofA);
  await readTermsAndTick();
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="send-code"]', { timeout: 15000 });
  check("a proof made for one address does not work for another", /verify your email again/i.test(await msg()) && (await academyCount()) === 0);
  const stillUnused = await q("SELECT count(*)::int AS n FROM signup_email_codes WHERE verified_at IS NOT NULL AND consumed_at IS NULL");
  check("…and that refused attempt did not use up the proof", stillUnused[0].n >= 1);

  // ----- the happy path -----
  await page.fill('input[name="adminEmail"]', EMAIL);
  await bypassCooldown();
  await verifyEmailWithCode(page, EMAIL);
  await page.click('[data-testid="to-terms"]');
  await readTermsAndTick();
  await Promise.all([page.waitForURL(/\/admin/, { timeout: 30000 }), page.click('button[type="submit"]')]);
  check("a verified email with all details creates the academy", /\/a\/[^/]+\/admin/.test(page.url()), page.url());

  const acad = (await q("SELECT * FROM academies WHERE name = $1", [ORG]))[0];
  check("the telephone and address are saved on the academy", acad.contact_phone === "+44 20 7946 0000" && acad.address_line1 === "1 Test Street" && acad.address_town === "London" && acad.address_postcode === "SW1A 1AA" && acad.address_country === "United Kingdom" && acad.address_line2 === null, JSON.stringify({ p: acad.contact_phone, a: acad.address_line1, t: acad.address_town }));
  const admin = (await q("SELECT email_verified_at FROM users WHERE academy_id = $1 AND role = 'ACADEMY_ADMIN'", [acad.id]))[0];
  check("the new admin's email is recorded as verified", !!admin?.email_verified_at);
  check("the proof was used up", (await q("SELECT count(*)::int AS n FROM signup_email_codes WHERE consumed_at IS NOT NULL"))[0].n >= 1);

  // ----- Super Admin sees the details -----
  const sa = await (await browser.newContext()).newPage();
  sa.setDefaultTimeout(15000);
  await sa.goto(`${BASE}/super-admin/login`);
  await sa.fill('input[name="email"]', "superadmin@skillsacademy.ai");
  await sa.fill('input[name="password"]', "SuperAdmin123!");
  await sa.click("form button[type=submit]");
  await sa.waitForURL((u) => !u.pathname.endsWith("/login"));
  await sa.goto(`${BASE}/super-admin/academies`);
  const card = await sa.locator("div.app-card").filter({ hasText: ORG }).first().locator('[data-testid="academy-contact"]').innerText();
  check("Super Admin → Academies shows the telephone and address", /\+44 20 7946 0000/.test(card) && /1 Test Street, London, SW1A 1AA, United Kingdom/.test(card), card);
} catch (err) {
  failures++;
  console.log("FAIL - exception", err instanceof Error ? err.message : err);
} finally {
  await browser.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
