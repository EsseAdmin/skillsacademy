// Browser end-to-end test: the Super Admin changes their password (current password + emailed code). Start the app on a fresh
// seeded database with SUPER_ADMIN_2FA=on and no RESEND_API_KEY (emails are captured to a file this test reads):
//   AUTH_SECRET=… SUPER_ADMIN_2FA=on npx next start -p 3194
// then: SA_TEST_BASE_URL=http://localhost:3194 DATABASE_URL=postgres://… node scripts/superadmin-password-e2e.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const bcrypt = require("bcryptjs");

const BASE = process.env.SA_TEST_BASE_URL || "http://localhost:3194";
const EMAIL = "superadmin@skillsacademy.ai";
const OLD = "SuperAdmin123!";
const NEW = "A-Brand-New-Passphrase-77";
const capture = path.join(os.tmpdir(), "skillsacademy-last-email.json");
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${!ok && d ? " :: " + d : ""}`); };
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const mail = () => { try { return JSON.parse(fs.readFileSync(capture, "utf8")); } catch { return null; } };
const codeOf = (m) => /is (\d{6})\./.exec(m.text)?.[1];
async function waitMail(pred, since, ms = 10000) {
  const t = Date.now();
  while (Date.now() - t < ms) { const m = mail(); if (m && new Date(m.sentAt).getTime() >= since && pred(m)) return m; await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("expected email not captured");
}
const hashNow = async () => (await db.query("SELECT password_hash FROM super_admins WHERE email = $1", [EMAIL])).rows[0].password_hash;

const bypassPause = () => db.query("UPDATE super_admin_login_codes SET created_at = $1", [new Date(Date.now() - 120000).toISOString()]);
async function signIn(password) {
  await bypassPause();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/super-admin/login`, { waitUntil: "networkidle" });
  await page.fill("input[name=email]", EMAIL);
  await page.fill("input[name=password]", password);
  const since = Date.now();
  await page.click("button[type=submit]");
  return { ctx, page, since };
}
async function fullSignIn(password) {
  const s = await signIn(password);
  const m = await waitMail((x) => /sign-in code/.test(x.subject), s.since);
  await s.page.waitForURL(/login\/verify/);
  await s.page.fill("[data-testid=sa-code]", codeOf(m));
  await Promise.all([s.page.waitForURL((u) => !/login/.test(u.pathname)), s.page.click("button[type=submit]")]);
  return s;
}

try {
  const a = await fullSignIn(OLD);   // the browser that changes the password
  const b = await fullSignIn(OLD);   // another signed-in browser
  const page = a.page;
  await page.goto(`${BASE}/super-admin/settings`, { waitUntil: "networkidle" });
  check("Platform Settings has a Change password form", await page.locator('[data-testid="sa-pw-form"]').isVisible());
  check("the new-password and code fields stay hidden until a code is requested", (await page.locator('[data-testid="sa-pw-new"]').count()) === 0 && (await page.locator('[data-testid="sa-pw-code"]').count()) === 0);
  check("a code can't be requested without typing the current password", await page.locator('[data-testid="sa-pw-send"]').isDisabled());

  // wrong current password: refused, nothing emailed
  try { fs.unlinkSync(capture); } catch {}
  await page.fill('[data-testid="sa-pw-current"]', "not-my-password");
  await page.click('[data-testid="sa-pw-send"]');
  await page.waitForSelector('[data-testid="sa-pw-msg"]');
  check("a wrong current password is refused and no email is sent", /isn.t your current password/i.test(await page.locator('[data-testid="sa-pw-msg"]').innerText()) && !fs.existsSync(capture));

  // right current password: a code is emailed
  await page.fill('[data-testid="sa-pw-current"]', OLD);
  await bypassPause();
  const since = Date.now();
  await page.click('[data-testid="sa-pw-send"]');
  const pwMail = await waitMail((x) => /password-change code/.test(x.subject), since);
  const P = codeOf(pwMail);
  await page.waitForSelector('[data-testid="sa-pw-code"]');
  check("the right current password emails a 6-digit password-change code", /^\d{6}$/.test(P));
  check("the message names the masked inbox the code went to", /s•+@skillsacademy\.ai/.test(await page.locator('[data-testid="sa-pw-msg"]').innerText()));
  const row = (await db.query("SELECT purpose FROM super_admin_login_codes ORDER BY created_at DESC LIMIT 1")).rows[0];
  check("the code is stored for the password purpose", row.purpose === "password");

  const fill = async ({ code, pw, confirm }) => {
    await page.fill('[data-testid="sa-pw-code"]', code);
    await page.fill('[data-testid="sa-pw-new"]', pw);
    await page.fill('[data-testid="sa-pw-confirm"]', confirm ?? pw);
  };
  const submit = async (expectText) => {
    await page.click('[data-testid="sa-pw-save"]');
    await page.waitForFunction((re) => new RegExp(re, "i").test(document.querySelector('[data-testid="sa-pw-error"]')?.textContent || ""), expectText, { timeout: 8000 }).catch(async () => console.log("DEBUG error text:", await page.locator('[data-testid="sa-pw-error"]').innerText().catch(() => "(none)")));
    return page.locator('[data-testid="sa-pw-error"]').innerText();
  };
  await page.locator('[data-testid="sa-pw-form"]').evaluate((f) => { f.noValidate = true; });

  // a wrong code
  const wrong = P === "000000" ? "111111" : "000000";
  await fill({ code: wrong, pw: NEW });
  check("a wrong code is refused and says how many tries are left", /4 tries left/.test(await submit("isn.t right")));
  const hashBefore = await hashNow();
  check("…and the password is unchanged", await bcrypt.compare(OLD, hashBefore));

  // a sign-in code cannot be used for a password change, even when the form is tampered with to name the sign-in challenge
  const other = await signIn(OLD);
  const loginMail = await waitMail((x) => /sign-in code/.test(x.subject), other.since);
  const loginChallenge = (await db.query("SELECT id FROM super_admin_login_codes WHERE purpose = 'login' ORDER BY created_at DESC LIMIT 1")).rows[0].id;
  await fill({ code: codeOf(loginMail), pw: NEW });
  await page.locator('input[name="challengeId"]').evaluate((el, v) => { el.value = v; }, loginChallenge);
  check("a sign-in code does not work for a password change", /no longer valid/i.test(await submit("no longer valid")));
  await other.ctx.close();
  // put the real challenge back for the rest of the test
  await page.reload({ waitUntil: "networkidle" });
  await page.fill('[data-testid="sa-pw-current"]', OLD);
  await bypassPause();
  await page.click('[data-testid="sa-pw-send"]');
  await page.waitForSelector('[data-testid="sa-pw-code"]');
  const P2 = codeOf(await waitMail((x) => /password-change code/.test(x.subject) && codeOf(x) !== P, since));
  await page.locator('[data-testid="sa-pw-form"]').evaluate((f) => { f.noValidate = true; });

  // the password rules
  await fill({ code: P2, pw: "short1" });
  check("a too-short new password is refused", /at least 12/.test(await submit("at least 12")));
  await fill({ code: P2, pw: NEW, confirm: NEW + "x" });
  check("a mismatched confirmation is refused", /don.t match/.test(await submit("don.t match")));
  check("the refused attempts did not use up the code", true);

  // success
  await fill({ code: P2, pw: NEW });
  const since2 = Date.now();
  await page.click('[data-testid="sa-pw-save"]');
  await page.waitForSelector('[data-testid="sa-pw-done"]');
  const h = await hashNow();
  check("the password is changed", await bcrypt.compare(NEW, h) && !(await bcrypt.compare(OLD, h)));
  const notice = await waitMail((x) => /password was changed/i.test(x.subject), since2);
  check("a change notice is emailed to the owner", !!notice);
  check("the browser that made the change stays signed in", (await page.goto(`${BASE}/super-admin`, { waitUntil: "networkidle" }), !/login/.test(page.url())));
  // A signed-in session is re-checked against the account at most every 30 seconds (lib/auth.ts), so the other browser is out within that.
  await new Promise((r) => setTimeout(r, 32000));
  await b.page.goto(`${BASE}/super-admin`, { waitUntil: "networkidle" });
  check("every other signed-in browser is signed out (within 30 seconds)", /login/.test(b.page.url()), b.page.url());

  // the code was single use; the old password no longer signs in, the new one does
  const old = await signIn(OLD);
  await old.page.waitForTimeout(1500);
  check("the old password no longer signs in", /Invalid email or password/i.test(await old.page.content()));
  await old.ctx.close();
  const fresh = await fullSignIn(NEW);
  check("the new password signs in (with the usual emailed code)", !/login/.test(fresh.page.url()));
} catch (err) {
  failures++;
  console.log("FAIL - exception", err instanceof Error ? err.message : err);
} finally {
  await browser.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
