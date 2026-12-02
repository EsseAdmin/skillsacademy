// Browser end-to-end test: a learner who registers themselves must verify their email before opening any course or module.
// Start the app with no RESEND_API_KEY (so each email is saved to the debug file this test reads) and a seeded database:
//   AUTH_SECRET=… npx next start -p 3193
// then: SIGNUP_TEST_BASE_URL=http://localhost:3193 DATABASE_URL=postgres://… node scripts/learner-verify-e2e.mjs
import { createRequire } from "node:module";
import { readLastEmail } from "./helpers/signup-account.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const bcrypt = require("bcryptjs");

const BASE = process.env.SIGNUP_TEST_BASE_URL || "http://localhost:3193";
const SLUG = process.env.LEARNER_VERIFY_SLUG || "brightwave";
let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); p.setDefaultTimeout(15000); return p; };
const stamp = Date.now();
const EMAIL = `lv-${stamp}@gmail.com`;
const EMAIL2 = `lv2-${stamp}@gmail.com`;
const PASS = "LearnerPass123!";

async function waitForMail(to, since, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const m = readLastEmail();
    if (m && m.to === to && new Date(m.sentAt).getTime() >= since) return m;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no email captured for ${to}`);
}
const linkIn = (mail) => /https?:\/\/\S+verify-email\/confirm\?\S+/.exec(mail.text)?.[0];
async function register(page, email, name, next) {
  await page.goto(`${BASE}/a/${SLUG}/register${next ? `?next=${encodeURIComponent(next)}` : ""}`, { waitUntil: "networkidle" });
  await page.fill('input[name="name"]', name);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', PASS);
  await page.fill('input[name="confirmPassword"]', PASS);
  const since = Date.now();
  await Promise.all([page.waitForURL(/verify-email/, { timeout: 20000 }), page.click('button[type="submit"]')]);
  return since;
}

try {
  const academy = (await q("SELECT id FROM academies WHERE slug = $1", [SLUG]))[0];
  const course = (await q("SELECT id FROM courses WHERE academy_id = $1 AND is_published = 1 AND price_pence = 0 LIMIT 1", [academy.id]))[0];
  const page = await newPage();

  // ----- registering lands on the holding page, with an email on its way -----
  const since = await register(page, EMAIL, "Verify Learner", `/a/${SLUG}/learner/courses/${course.id}`);
  check("registering sends the learner to the verify-your-email page", /verify-email\?needed=1/.test(page.url()) && (await page.locator('[data-testid="verify-needed"]').isVisible()), page.url());
  check("…which names the address the link was sent to", (await page.locator('[data-testid="verify-needed-intro"]').innerText()).includes(EMAIL));
  const row = (await q("SELECT self_registered, email_verified_at FROM users WHERE email = $1 AND academy_id = $2", [EMAIL, academy.id]))[0];
  check("the account is marked self-registered and unverified", Number(row.self_registered) === 1 && row.email_verified_at === null);
  const mail = await waitForMail(EMAIL, since);
  const link = linkIn(mail);
  check("a verification link was emailed", !!link, mail.subject);

  // ----- nothing in the learner area opens -----
  const held = async (path) => {
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
    return /verify-email\?needed=1/.test(page.url()) && (await page.locator('[data-testid="verify-needed"]').count()) === 1;
  };
  check("the learner dashboard is held back", await held(`/a/${SLUG}/learner`));
  check("the course catalogue is held back", await held(`/a/${SLUG}/learner/catalog`));
  check("a course page is held back", await held(`/a/${SLUG}/learner/courses/${course.id}`));
  check("enrolling page is held back", await held(`/a/${SLUG}/learner/enrol/${course.id}`));
  check("a module page is held back", await held(`/a/${SLUG}/learner/activity/anything`));
  // the public course page's Enrol button leads to the same place
  await page.goto(`${BASE}/a/${SLUG}/courses/${course.id}`, { waitUntil: "networkidle" });
  const enrol = page.locator('[data-testid="enrol"]');
  if (await enrol.count()) {
    await Promise.all([page.waitForURL(/verify-email/, { timeout: 15000 }), enrol.first().click()]);
    check("Enrol on the public course page leads to the verify page, not into the course", /verify-email/.test(page.url()));
  } else check("Enrol button found", false);
  check("no enrolment was created", (await q("SELECT count(*)::int AS n FROM enrollments WHERE learner_id = (SELECT id FROM users WHERE email = $1 AND academy_id = $2)", [EMAIL, academy.id]))[0].n === 0);

  // ----- files and SCORM are held back too -----
  const mod = (await q("SELECT id FROM modules WHERE academy_id = $1 AND content_type IN ('FILE','VIDEO','MEDIA','FOLDER') LIMIT 1", [academy.id]))[0];
  const apiGet = (p) => page.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, body: await r.text() }; }, p);
  if (mod) {
    const f = await apiGet(`/api/files/${mod.id}`);
    check("a module's file is refused with the verify message", f.status === 403 && /verify your email/i.test(f.body), `${f.status} ${f.body.slice(0, 80)}`);
  }
  const sc = await apiGet(`/api/scorm/attempts/none`);
  check("SCORM progress is refused with the verify message", sc.status === 403 && /verify your email/i.test(sc.body), `${sc.status} ${sc.body.slice(0, 80)}`);

  // ----- resend -----
  await page.goto(`${BASE}/a/${SLUG}/verify-email?needed=1`, { waitUntil: "networkidle" });
  const since2 = Date.now();
  await page.click('[data-testid="verify-needed-resend"]');
  await page.waitForSelector('[data-testid="verify-needed-msg"], [data-testid="verify-needed-error"]');
  // the registration email was sent moments ago; the per-minute limit may apply to a resend only after a resend
  const first = (await page.locator('[data-testid="verify-needed-msg"]').count()) === 1;
  check("asking for a new link works and says where it went", first && (await page.locator('[data-testid="verify-needed-msg"]').innerText()).includes(EMAIL));
  const mail2 = await waitForMail(EMAIL, since2);
  const link2 = linkIn(mail2);
  check("a new link is emailed", !!link2 && link2 !== link);
  await page.click('[data-testid="verify-needed-resend"]');
  await page.waitForSelector('[data-testid="verify-needed-error"]');
  check("asking again straight away is held back", /wait a minute/i.test(await page.locator('[data-testid="verify-needed-error"]').innerText()));
  check("the old link no longer works once a new one is issued", await (async () => {
    const p = await newPage();
    await p.goto(link, { waitUntil: "networkidle" });
    const bad = /verify-email\?error=/.test(p.url());
    await p.context().close();
    return bad;
  })());

  // ----- the real link verifies and opens the course the learner was heading for -----
  await page.goto(link2, { waitUntil: "networkidle" });
  check("a link from a resend opens the learner area", /\/learner/.test(page.url()) && !/verify-email/.test(page.url()), page.url());
  const after = (await q("SELECT email_verified_at FROM users WHERE email = $1 AND academy_id = $2", [EMAIL, academy.id]))[0];
  check("the account is now verified", !!after.email_verified_at);
  await page.goto(`${BASE}/a/${SLUG}/learner/catalog`, { waitUntil: "networkidle" });
  check("the catalogue now opens", /\/learner\/catalog/.test(page.url()) && (await page.locator('[data-testid="verify-needed"]').count()) === 0);
  await page.goto(`${BASE}/a/${SLUG}/verify-email?needed=1`, { waitUntil: "networkidle" });
  check("the holding page tells a verified learner they can carry on", (await page.locator('[data-testid="verify-needed-done"]').count()) === 1);

  // ----- the first link remembers the course the learner was heading for -----
  const EMAIL4 = `lv4-${stamp}@gmail.com`;
  const p4 = await newPage();
  const since4 = await register(p4, EMAIL4, "Heading For A Course", `/a/${SLUG}/learner/courses/${course.id}`);
  const link4 = linkIn(await waitForMail(EMAIL4, since4));
  check("the emailed link carries the course the learner wanted", !!link4 && link4.includes("next="), link4);
  await p4.goto(link4, { waitUntil: "networkidle" });
  check("opening it verifies the learner and lands on that course (the enrol step, as they are not yet enrolled)", p4.url().includes(`/learner/enrol/${course.id}`) || p4.url().includes(`/learner/courses/${course.id}`), p4.url());

  // ----- a second account: log out, log back in unverified -----
  const p2 = await newPage();
  await register(p2, EMAIL2, "Second Learner");
  await p2.click('[data-testid="verify-needed-signout"]');
  await p2.waitForURL(/\/login/);
  await p2.fill('input[name="email"]', EMAIL2);
  await p2.fill('input[name="password"]', PASS);
  await Promise.all([p2.waitForURL(/verify-email/, { timeout: 20000 }), p2.click('form button[type="submit"]')]);
  check("signing out and in again still holds an unverified learner back", (await p2.locator('[data-testid="verify-needed"]').count()) === 1);

  // ----- a learner an admin added is NOT held back -----
  const adminAdded = `lv-admin-${stamp}@gmail.com`;
  const hash = await bcrypt.hash(PASS, 10);
  await db.query("INSERT INTO users (id, academy_id, role, name, email, password_hash, created_at, self_registered) VALUES ($1,$2,'LEARNER','Added By Admin',$3,$4,$5,0)", [`lv-${stamp}`, academy.id, adminAdded, hash, new Date().toISOString()]);
  const p3 = await newPage();
  await p3.goto(`${BASE}/a/${SLUG}/login`, { waitUntil: "networkidle" });
  await p3.fill('input[name="email"]', adminAdded);
  await p3.fill('input[name="password"]', PASS);
  await Promise.all([p3.waitForURL(/\/learner/, { timeout: 20000 }), p3.click('form button[type="submit"]')]);
  check("a learner added by an admin (not self-registered) goes straight in", /\/learner/.test(p3.url()) && (await p3.locator('[data-testid="verify-needed"]').count()) === 0);
} catch (err) {
  failures++;
  console.log("FAIL - exception", err instanceof Error ? err.message : err);
} finally {
  await browser.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
