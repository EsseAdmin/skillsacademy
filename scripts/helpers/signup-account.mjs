// Shared by the sign-up browser tests: fills step 4 of the academy wizard ("Your Account"), including the emailed 6-digit code.
// The app under test must be started with SIGNUP_CODE_WITHOUT_MAIL=1 and no RESEND_API_KEY, so the code email is saved to a
// temporary file (the same one lib/email.ts writes) that is read here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEBUG_PATH = path.join(os.tmpdir(), "skillsacademy-last-email.json");

export function readLastEmail() {
  try {
    return JSON.parse(fs.readFileSync(DEBUG_PATH, "utf8"));
  } catch {
    return null;
  }
}

/** Waits for the code email to `email` sent after `sinceMs` and returns the 6 digits. */
export async function waitForCode(email, sinceMs, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const mail = readLastEmail();
    if (mail && mail.to === email && new Date(mail.sentAt).getTime() >= sinceMs) {
      const m = /\b(\d{6})\b/.exec(mail.text || "");
      if (m) return m[1];
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no verification code email was captured for ${email}`);
}

export async function verifyEmailWithCode(page, email) {
  const since = Date.now();
  await page.click('[data-testid="send-code"]');
  const code = await waitForCode(email, since);
  await page.fill('[data-testid="code-input"]', code);
  await page.click('[data-testid="verify-code"]');
  await page.waitForSelector('[data-testid="email-verified"]');
  return code;
}

export async function fillContactDetails(page, over = {}) {
  const d = { phone: "+44 20 7946 0000", line1: "1 Test Street", town: "London", postcode: "SW1A 1AA", country: "United Kingdom", ...over };
  await page.fill('input[name="phone"]', d.phone);
  await page.fill('input[name="addressLine1"]', d.line1);
  await page.fill('input[name="addressTown"]', d.town);
  await page.fill('input[name="addressPostcode"]', d.postcode);
  await page.fill('input[name="addressCountry"]', d.country);
}

export async function completeAccountStep(page, { email, name = "Test Admin", password = "TestPass123!" }) {
  await page.fill('input[name="adminName"]', name);
  await page.fill('input[name="adminEmail"]', email);
  await verifyEmailWithCode(page, email);
  await fillContactDetails(page);
  await page.fill('input[name="password"]', password);
}

/** Scrolls the Terms box to the end and ticks the box (works on the registration page and in the academy wizard). */
export async function readTermsAndTick(page) {
  await page.locator('[data-testid="terms-box"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(250);
  if (!(await page.locator('[data-testid="terms-accept"]').isChecked())) await page.check('[data-testid="terms-accept"]');
}

/**
 * Registers an organisation on /signup (company, owner, verified email, phone, address, password, Terms). Ends on the
 * "create your first academy" page (/account/new) with the account signed in.
 */
export async function registerOrganisation(page, base, { email, company = "Test Organisation Ltd", name = "Test Admin", password = "TestPass123!", sector, plan } = {}) {
  await page.goto(`${base}/signup${plan ? `?plan=${plan}` : ""}`, { waitUntil: "networkidle" });
  if (sector) await page.click(`button[aria-label="Sector"] , [aria-label="Sector"] button:has-text("${sector}")`).catch(() => {});
  await page.fill('[data-testid="signup-company"]', company);
  await completeAccountStep(page, { email, name, password });
  await page.click('[data-testid="to-terms"]');
  await readTermsAndTick(page);
  await Promise.all([page.waitForURL(/\/account\/new/, { timeout: 30000 }), page.click('[data-testid="register-submit"]')]);
}

/**
 * Runs the academy wizard on /account/new. `ai` is an optional "Describe your academy" prompt (needs the AI panel to be
 * available), `logo` a file path, `planIndex` which plan card. Resolves once the academy's admin page has loaded.
 */
export async function createAcademyInWizard(page, { name, slug, language, ai, logo, planIndex = 0, templateIndex, terms = false } = {}) {
  if (language) await page.click(`[data-testid="language-${language}"]`);
  if (ai) {
    await page.fill('textarea[name="prompt"]', ai);
    await page.click('button:has-text("Generate with AI")');
    await page.waitForFunction(() => /Courses:|Generated from/.test(document.body.innerText), { timeout: 30000 });
  }
  await page.fill('input[placeholder="e.g. Brightwave Consulting"]', name);
  if (slug) await page.fill('input[placeholder="brightwave"]', slug);
  await page.click('button:has-text("Continue")');
  if (templateIndex !== undefined) await page.locator("button", { has: page.locator("div[style*='linear-gradient']") }).nth(templateIndex).click();
  await page.click('button:has-text("Continue")');
  await page.locator(".tier-card").nth(planIndex).click();
  await page.click('button:has-text("Continue")');
  if (logo) await page.setInputFiles('[data-testid="signup-logo"]', logo);
  if (terms) {
    await page.click('[data-testid="to-terms"]');
    await readTermsAndTick(page);
  }
  await Promise.all([page.waitForURL(/\/a\/[^/]+\/admin/, { timeout: 60000 }), page.click('[data-testid="create-academy"]')]);
}
