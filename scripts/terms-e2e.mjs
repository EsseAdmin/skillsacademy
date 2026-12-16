// Browser end-to-end test for the Terms & Conditions step of registering an organisation (and of the academy wizard when an account has not accepted the current version) and the public /terms page.
// Start the app with the four TERMS_* variables set, then:
//   TERMS_TEST_BASE_URL=http://localhost:3190 DATABASE_URL=postgres://… node scripts/terms-e2e.mjs
import { completeAccountStep, createAcademyInWizard, readTermsAndTick } from "./helpers/signup-account.mjs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");

const BASE = process.env.TERMS_TEST_BASE_URL || "http://localhost:3190";
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);

try {
  // ----- public page -----
  await page.goto(`${BASE}/terms`);
  const body = await page.locator('[data-testid="terms-page"]').innerText();
  check("/terms shows the terms", /About these terms/.test(body) && /Governing law and courts/.test(body) && /Contact us/.test(body));
  check("/terms shows the company details from the environment", /Terms Test Ltd/.test(body) && /legal@terms-test\.example/.test(body));
  check("no draft notice once the details are set", (await page.locator('[data-testid="terms-draft-notice"]').count()) === 0);
  check("/terms shows the version", /Version 1\.0/.test(await page.locator("body").innerText()));

  // ----- registration: two steps, the second is the Terms -----
  const company = `Terms Test Org ${Date.now()}`;
  await page.goto(`${BASE}/signup`, { waitUntil: "networkidle" });
  const steps = await page.locator("body").innerText();
  check("the step bar lists the details step and Terms & Conditions", /1\s*Your organisation/.test(steps) && /2\s*Terms & Conditions/.test(steps));

  // the details step will not move on until they are valid
  await page.click('[data-testid="to-terms"]');
  check("Continue with empty details stays on the details", await page.locator('input[name="adminName"]').isVisible() && !(await page.locator('[data-testid="terms-box"]').isVisible()));
  const email = `terms-${Date.now()}@gmail.com`;
  await page.fill('[data-testid="signup-company"]', company);
  await completeAccountStep(page, { name: "Terms Admin", email });
  await page.click('[data-testid="to-terms"]');
  check("with valid details Continue shows the Terms", await page.locator('[data-testid="terms-box"]').isVisible());
  check("the details are hidden but still in the form", !(await page.locator('input[name="adminName"]').isVisible()) && (await page.locator('input[name="adminName"]').inputValue()) === "Terms Admin");

  // read to the end, tick, register
  const accept = page.locator('[data-testid="terms-accept"]');
  const create = page.locator('[data-testid="register-submit"]');
  check("tick box is disabled until the terms are scrolled to the end", await accept.isDisabled());
  check("Register is disabled before ticking", await create.isDisabled());
  check("the box really scrolls (terms are longer than the box)", await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollHeight > el.clientHeight + 50));
  await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(300);
  check("scrolling to the end enables the tick box", await accept.isEnabled());
  check("Register is still disabled until it is ticked", await create.isDisabled());
  // back keeps what was typed
  await page.click('[data-testid="terms-step"] button:has-text("Back")');
  check("Back returns to the details with them kept", (await page.locator('input[name="adminEmail"]').inputValue()) === email);
  await page.click('[data-testid="to-terms"]');

  // the server refuses when the tick or version is missing (client controls bypassed)
  await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.evaluate(() => document.querySelector('[data-testid="register-submit"]').removeAttribute("disabled"));
  await create.click();
  await page.waitForSelector('[data-testid="signup-error"]');
  check("server refuses an un-ticked submission", /accept the Terms/i.test(await page.locator('[data-testid="signup-error"]').innerText()));
  check("no account was created by that attempt", (await db.query("SELECT 1 FROM accounts WHERE owner_email = $1", [email])).rowCount === 0);
  await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.check('[data-testid="terms-accept"]');
  await page.evaluate(() => { document.querySelector('input[name="termsVersion"]').value = "0.1"; });
  await create.click();
  await page.waitForFunction(() => /just been updated/i.test(document.body.innerText));
  check("server refuses an out-of-date version", true);
  check("still no account", (await db.query("SELECT 1 FROM accounts WHERE owner_email = $1", [email])).rowCount === 0);

  // the proper route
  await page.evaluate(() => { document.querySelector('input[name="termsVersion"]').value = "1.0"; });
  await create.click();
  await page.waitForURL(/\/account\/new/, { timeout: 30000 }).catch(async () => {
    console.log("DEBUG error text:", await page.locator('[data-testid="signup-error"]').innerText().catch(() => "(none)"), "| disabled:", await create.isDisabled(), "| accepted:", await accept.isChecked());
  });
  check("ticking and registering lands on the first-academy page", /\/account\/new/.test(page.url()), page.url());
  const acct = (await db.query("SELECT id, terms_version, terms_accepted_at FROM accounts WHERE owner_email = $1", [email])).rows[0];
  check("the account records the accepted version and time", acct?.terms_version === "1.0" && !!acct?.terms_accepted_at, JSON.stringify(acct));

  // ----- the wizard does not ask again while the account has accepted the current version -----
  check("no Terms step in the academy wizard", (await page.locator('[data-testid="terms-box"]').count()) === 0 && !/Terms & Conditions/.test(await page.locator("body").innerText().then((t) => t.split("\n").filter((l) => /^\d\s+\S/.test(l)).join("|"))));
  const org = `Terms Academy ${Date.now()}`;
  await createAcademyInWizard(page, { name: org });
  const row = (await db.query("SELECT terms_version, terms_accepted_at, terms_accepted_by FROM academies WHERE name = $1", [org])).rows[0];
  check("the academy records the account's accepted version, time and who accepted", row?.terms_version === "1.0" && !!row?.terms_accepted_at && row?.terms_accepted_by === email, JSON.stringify(row));

  // ----- a new Terms version: the wizard asks again for the next academy -----
  await db.query("UPDATE accounts SET terms_version = '0.9' WHERE id = $1", [acct.id]);
  await page.goto(`${BASE}/account/new`, { waitUntil: "networkidle" });
  const org2 = `Terms Academy Two ${Date.now()}`;
  await page.fill('input[placeholder="e.g. Brightwave Consulting"]', org2);
  await page.click('button:has-text("Continue")');
  await page.click('button:has-text("Continue")');
  await page.locator(".tier-card").first().click();
  await page.click('button:has-text("Continue")');
  check("the wizard has a fifth step for the Terms when the account's version is out of date", /5\s*Terms & Conditions/.test(await page.locator("body").innerText()));
  await page.click('[data-testid="to-terms"]');
  check("the Terms are shown and the tick box starts disabled", (await page.locator('[data-testid="terms-box"]').isVisible()) && (await page.locator('[data-testid="terms-accept"]').isDisabled()));
  await page.evaluate(() => document.querySelector('[data-testid="create-academy"]').removeAttribute("disabled"));
  await page.click('[data-testid="create-academy"]');
  await page.waitForSelector('[data-testid="signup-error"]');
  check("the server refuses a second academy without accepting the new Terms", /accept the Terms/i.test(await page.locator('[data-testid="signup-error"]').innerText()) && (await db.query("SELECT 1 FROM academies WHERE name = $1", [org2])).rowCount === 0);
  await readTermsAndTick(page);
  await Promise.all([page.waitForURL(/\/a\/[^/]+\/admin/, { timeout: 60000 }), page.click('[data-testid="create-academy"]')]);
  check("after accepting, the second academy is created and the account's version is brought up to date", (await db.query("SELECT terms_version FROM accounts WHERE id = $1", [acct.id])).rows[0].terms_version === "1.0");
} catch (e) {
  failures++;
  console.log("FAIL - exception", e);
} finally {
  await browser.close();
  await db.end();
}
console.log(failures ? `${failures} terms e2e check(s) FAILED` : "All terms e2e checks passed.");
process.exit(failures ? 1 : 0);
