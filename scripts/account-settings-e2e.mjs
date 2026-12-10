// Browser end-to-end test: the optional company name at step 4 of sign-up, and the academy admin's Account Settings page
// (company, admin name, academy name, email, telephone, address; a changed email must be proved with an emailed code). Start the app with:
//   SIGNUP_CODE_WITHOUT_MAIL=1 (and no RESEND_API_KEY) AUTH_SECRET=… npx next start -p 3192
// then: SIGNUP_TEST_BASE_URL=http://localhost:3192 DATABASE_URL=postgres://… node scripts/account-settings-e2e.mjs
import { createRequire } from "node:module";
import { waitForCode, completeAccountStep } from "./helpers/signup-account.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");

const BASE = process.env.SIGNUP_TEST_BASE_URL || "http://localhost:3192";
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
const EMAIL = `acct-${stamp}@gmail.com`;
const NEW_EMAIL = `acct-new-${stamp}@gmail.com`;
const TAKEN = `acct-taken-${stamp}@gmail.com`;
const ORG = `Account Test Org ${stamp}`;
const COMPANY = `Account Test Ltd ${stamp}`;
const bypassCooldown = () => db.query("UPDATE signup_email_codes SET created_at = $1", [new Date(Date.now() - 120000).toISOString()]);
const msg = async () => ((await page.locator('[data-testid="account-email-msg"]').count()) ? await page.locator('[data-testid="account-email-msg"]').innerText() : "");
async function readTermsAndTick() {
  await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(250);
  if (!(await page.locator('[data-testid="terms-accept"]').isChecked())) await page.check('[data-testid="terms-accept"]');
}

try {
  // ----- sign-up: optional company name on step 4 -----
  await page.goto(`${BASE}/signup`, { waitUntil: "networkidle" });
  await page.fill('input[placeholder="e.g. Brightwave Consulting"]', ORG);
  await page.click('button:has-text("Continue")');
  await page.click('button:has-text("Continue")');
  await page.locator(".tier-card").first().click();
  await page.click('button:has-text("Continue")');
  check("step 4 has a company name field", await page.locator('[data-testid="signup-company"]').isVisible());
  check("…and it is optional", (await page.locator('[data-testid="signup-company"]').getAttribute("required")) === null);
  await page.fill('[data-testid="signup-company"]', COMPANY);
  await completeAccountStep(page, { email: EMAIL, name: "Account Admin" });
  await page.click('[data-testid="to-terms"]');
  await readTermsAndTick();
  await Promise.all([page.waitForURL(/\/admin/, { timeout: 30000 }), page.click('button[type="submit"]')]);
  const acad = (await q("SELECT * FROM academies WHERE name = $1", [ORG]))[0];
  const slug = acad.slug;
  check("the company name is saved on the academy", acad.company_name === COMPANY);

  // ----- the Account Settings page -----
  check("the admin menu has an Account Settings item", (await page.locator(`a[href="/a/${slug}/admin/account"]`).count()) > 0);
  await page.goto(`${BASE}/a/${slug}/admin/account`, { waitUntil: "networkidle" });
  const val = (t) => page.locator(`[data-testid="${t}"]`).inputValue();
  check("the page shows the current company, name, academy, email and telephone",
    (await val("account-company")) === COMPANY && (await val("account-admin-name")) === "Account Admin" && (await val("account-academy-name")) === ORG && (await val("account-email")) === EMAIL && (await val("account-phone")) === "+44 20 7946 0000");
  check("…and the address", (await page.locator('input[name="addressLine1"]').inputValue()) === "1 Test Street" && (await page.locator('input[name="addressPostcode"]').inputValue()) === "SW1A 1AA");
  check("no code box while the email is unchanged", (await page.locator('[data-testid="account-send-code"]').count()) === 0);

  // ----- an ordinary save (email unchanged) -----
  await page.fill('[data-testid="account-company"]', COMPANY + " Group");
  await page.fill('[data-testid="account-admin-name"]', "Renamed Admin");
  await page.fill('[data-testid="account-academy-name"]', ORG + " Renamed");
  await page.fill('[data-testid="account-phone"]', "020 7946 1111");
  await page.fill('input[name="addressLine1"]', "2 New Road");
  await page.click('[data-testid="account-save"]');
  await page.waitForSelector('[data-testid="account-success"]');
  let a2 = (await q("SELECT * FROM academies WHERE id = $1", [acad.id]))[0];
  const u2 = (await q("SELECT * FROM users WHERE academy_id = $1 AND role = 'ACADEMY_ADMIN'", [acad.id]))[0];
  check("company, academy name, telephone and address are updated", a2.company_name === COMPANY + " Group" && a2.name === ORG + " Renamed" && a2.contact_phone === "020 7946 1111" && a2.address_line1 === "2 New Road");
  check("the admin's own name is updated", u2.name === "Renamed Admin" && u2.email === EMAIL);
  check("the sidebar display name followed the academy name", a2.logo_text === ORG + " Renamed");
  await page.reload({ waitUntil: "networkidle" });
  check("the new admin name shows in the portal after a reload", /Renamed Admin/.test(await page.locator("body").innerText()));

  // ----- the server checks the details -----
  await page.locator('[data-testid="account-form"]').evaluate((f) => { f.noValidate = true; });
  await page.fill('[data-testid="account-phone"]', "call me");
  await page.click('[data-testid="account-save"]');
  await page.waitForSelector('[data-testid="account-error"]');
  check("a bad telephone number is refused", /telephone number/i.test(await page.locator('[data-testid="account-error"]').innerText()));
  await page.fill('[data-testid="account-phone"]', "020 7946 1111");
  await page.fill('[data-testid="account-admin-name"]', "");
  await page.click('[data-testid="account-save"]');
  await page.waitForFunction(() => /enter your name/i.test(document.querySelector('[data-testid="account-error"]')?.textContent || ""));
  check("an empty name is refused", true);
  await page.fill('[data-testid="account-admin-name"]', "Renamed Admin");

  // ----- changing the email needs the emailed code -----
  await page.fill('[data-testid="account-email"]', NEW_EMAIL);
  check("a changed email shows the verification step and disables Save", (await page.locator('[data-testid="account-send-code"]').isVisible()) && (await page.locator('[data-testid="account-save"]').isDisabled()));
  check("the email is not saved yet", (await q("SELECT email FROM users WHERE id = $1", [u2.id]))[0].email === EMAIL);

  // an address another person in the academy uses is refused
  await db.query("INSERT INTO users (id, academy_id, role, name, email, password_hash, created_at) VALUES ($1,$2,'LEARNER','Other',$3,'x',$4)", [`u-${stamp}`, acad.id, TAKEN, new Date().toISOString()]);
  await page.fill('[data-testid="account-email"]', TAKEN);
  await page.click('[data-testid="account-send-code"]');
  await page.waitForFunction(() => /already uses/i.test(document.querySelector('[data-testid="account-email-msg"]')?.textContent || ""));
  check("an address already used in this academy is refused", /already uses/i.test(await msg()));

  await page.fill('[data-testid="account-email"]', NEW_EMAIL);
  const since = Date.now();
  await page.click('[data-testid="account-send-code"]');
  const real = await waitForCode(NEW_EMAIL, since);
  await page.waitForSelector('[data-testid="account-code-input"]');
  check("a code is emailed to the NEW address", /\d{6}/.test(real) && /6-digit code to/.test(await msg()));
  const wrong = real === "000000" ? "111111" : "000000";
  await page.fill('[data-testid="account-code-input"]', wrong);
  await page.click('[data-testid="account-verify-code"]');
  await page.waitForFunction(() => /isn.t right/.test(document.querySelector('[data-testid="account-email-msg"]')?.textContent || ""));
  check("a wrong code is refused", /4 tries left/.test(await msg()) && (await page.locator('[data-testid="account-save"]').isDisabled()));
  await page.fill('[data-testid="account-code-input"]', real);
  await page.click('[data-testid="account-verify-code"]');
  await page.waitForSelector('[data-testid="account-email-verified"]');
  check("the right code verifies the new address and enables Save", await page.locator('[data-testid="account-save"]').isEnabled());

  // editing the address again drops the verification
  await page.fill('[data-testid="account-email"]', `x-${NEW_EMAIL}`);
  check("editing the address drops the verification", (await page.locator('[data-testid="account-email-verified"]').count()) === 0 && (await page.locator('[data-testid="account-save"]').isDisabled()));
  await page.fill('[data-testid="account-email"]', NEW_EMAIL);
  check("going back to the verified address keeps it verified", (await page.locator('[data-testid="account-email-verified"]').count()) === 1);

  // the server refuses a changed email with no proof
  await page.locator('input[name="emailProof"]').evaluate((el) => { el.value = ""; });
  await page.click('[data-testid="account-save"]');
  await page.waitForFunction(() => /verify the new email/i.test(document.querySelector('[data-testid="account-error"]')?.textContent || ""));
  check("the server refuses a changed email without the code", /verify the new email/i.test(await page.locator('[data-testid="account-error"]').innerText()) && (await q("SELECT email FROM users WHERE id = $1", [u2.id]))[0].email === EMAIL);
  await page.reload({ waitUntil: "networkidle" });

  // do it properly
  await page.fill('[data-testid="account-email"]', NEW_EMAIL);
  await bypassCooldown();
  const since2 = Date.now();
  await page.click('[data-testid="account-send-code"]');
  const code2 = await waitForCode(NEW_EMAIL, since2);
  await page.fill('[data-testid="account-code-input"]', code2);
  await page.click('[data-testid="account-verify-code"]');
  await page.waitForSelector('[data-testid="account-email-verified"]');
  await page.click('[data-testid="account-save"]');
  await page.waitForSelector('[data-testid="account-success"]');
  const u3 = (await q("SELECT * FROM users WHERE id = $1", [u2.id]))[0];
  a2 = (await q("SELECT * FROM academies WHERE id = $1", [acad.id]))[0];
  check("the sign-in email is changed", u3.email === NEW_EMAIL && !!u3.email_verified_at);
  check("the academy's contact email followed it", a2.contact_email === NEW_EMAIL);
  check("the proof was used up", (await q("SELECT count(*)::int AS n FROM signup_email_codes WHERE consumed_at IS NOT NULL"))[0].n >= 2);
  await page.reload({ waitUntil: "networkidle" });
  check("still signed in, showing the new email", (await val("account-email")) === NEW_EMAIL);

  // ----- the new email signs in; the old one no longer does -----
  const fresh = await (await browser.newContext()).newPage();
  fresh.setDefaultTimeout(15000);
  const tryLogin = async (email) => {
    await fresh.goto(`${BASE}/a/${slug}/login`);
    await fresh.fill('input[name="email"]', email);
    await fresh.fill('input[name="password"]', "TestPass123!");
    await fresh.click("form button[type=submit]");
    await fresh.waitForTimeout(2500);
    return /\/admin/.test(fresh.url());
  };
  check("signing in with the new email works", await tryLogin(NEW_EMAIL));
  const fresh2 = await (await browser.newContext()).newPage();
  fresh2.setDefaultTimeout(15000);
  await fresh2.goto(`${BASE}/a/${slug}/login`);
  await fresh2.fill('input[name="email"]', EMAIL);
  await fresh2.fill('input[name="password"]', "TestPass123!");
  await fresh2.click("form button[type=submit]");
  await fresh2.waitForTimeout(2500);
  check("signing in with the old email no longer works", !/\/admin/.test(fresh2.url()));
} catch (err) {
  failures++;
  console.log("FAIL - exception", err instanceof Error ? err.message : err);
} finally {
  await browser.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
