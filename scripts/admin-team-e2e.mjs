// Browser end-to-end test for pass 80: an academy admin can add (and suspend / remove) other academy admins.
// Covers: the role choice on People, adding an admin with a password the admin sets, that admin signing in and managing the academy,
// the admins list (you can't suspend or remove yourself), suspending an admin (they can't sign in), removing an admin (what they made is
// handed to the admin who removed them), duplicate email, that instructors can't add admins (even with a tampered form), the cap, and
// that another academy's admins are untouched.
//
// Start the app on a fresh seeded database (port 3200) with NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs" AUTH_SECRET=e2e-secret, then:
//   DATABASE_URL=postgres://… node scripts/admin-team-e2e.mjs
import crypto from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const BASE = process.env.TEAM_BASE_URL || "http://localhost:3200";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async () => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } }); const p = await ctx.newPage(); p.setDefaultTimeout(20000); return p; };
const text = async (p) => (await p.locator("body").innerText()).replace(/\s+/g, " ");
async function tryLogin(p, slug, email, password) {
  await p.goto(`${BASE}/a/${slug}/login`);
  await p.fill('input[name="email"]', email);
  await p.fill('input[name="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(2500);
  return /\/(admin|instructor|learner)/.test(p.url()) && !/login/.test(p.url());
}
async function addPerson(p, { name, email, role, password }) {
  await p.goto(`${BASE}/a/brightwave/admin/people`);
  await p.waitForLoadState("networkidle");
  await p.fill('input[name="name"]', name);
  await p.fill('input[name="email"]', email);
  await p.selectOption('select[name="role"]', role);
  if (password) { await p.check('input[type="checkbox"]'); await p.fill('input[name="password"]', password); }
  await p.click('button:has-text("Add Person")');
  await p.waitForSelector('[data-testid="add-user-info"], [data-testid="add-user-error"]');
  return (await p.locator('[data-testid="add-user-info"], [data-testid="add-user-error"]').innerText()).trim();
}

try {
  const academy = (await db.query("SELECT id FROM academies WHERE slug='brightwave'")).rows[0];
  const admin1 = (await db.query("SELECT id FROM users WHERE email='admin@brightwave.example'")).rows[0];
  const PW = "Brand-new-pass-1";

  const a1 = await newPage();
  check("the first admin signs in", await tryLogin(a1, "brightwave", "admin@brightwave.example", "Password123!"));
  await a1.goto(`${BASE}/a/brightwave/admin/people`);
  const options = await a1.locator('select[name="role"] option').allInnerTexts();
  check("the People form offers 'Academy admin' as a role", options.some((o) => /Academy admin/.test(o)), options.join(" | "));
  check("the admins list shows only the first admin, marked 'You', with no Suspend or Remove on their own row", (await a1.locator('[data-testid="admins-card"] [data-testid="person-row"]').count()) === 1 && /You/.test(await a1.locator('[data-testid="admins-card"]').innerText()) && (await a1.locator('[data-testid="admins-card"] button:has-text("Remove")').count()) === 0 && (await a1.locator('[data-testid="admins-card"] button:has-text("Suspend")').count()) === 0);

  // ---- add a second admin with a password
  const msg = await addPerson(a1, { name: "Second Admin", email: "second.admin@brightwave.example", role: "ACADEMY_ADMIN", password: PW });
  check("adding an admin confirms it", /Second Admin was added as an academy admin/.test(msg), msg);
  check("the form is cleared after adding", (await a1.inputValue('input[name="name"]')) === "");
  const row = (await db.query("SELECT id, role, academy_id FROM users WHERE email='second.admin@brightwave.example'")).rows[0];
  check("the new person is an academy admin of this academy", row?.role === "ACADEMY_ADMIN" && row.academy_id === academy.id);
  await a1.goto(`${BASE}/a/brightwave/admin/people`);
  check("the admins list now shows both, the new one with Suspend and Remove", (await a1.locator('[data-testid="admins-card"] [data-testid="person-row"]').count()) === 2 && (await a1.locator('[data-testid="admins-card"] button:has-text("Remove")').count()) === 1);
  check("a duplicate email is refused", /already exists/.test(await addPerson(a1, { name: "Dup", email: "second.admin@brightwave.example", role: "ACADEMY_ADMIN" })));

  // ---- the second admin works as an admin
  const a2 = await newPage();
  check("the second admin signs in with the password they were given", await tryLogin(a2, "brightwave", "second.admin@brightwave.example", PW) && /\/admin/.test(a2.url()));
  await a2.goto(`${BASE}/a/brightwave/admin/courses`);
  check("and can open the academy's courses", (await a2.locator('a[href*="/admin/courses/"]').count()) > 0);
  await a2.goto(`${BASE}/a/brightwave/admin/people`);
  check("they see both admins, themselves marked 'You'", (await a2.locator('[data-testid="admins-card"] [data-testid="person-row"]').count()) === 2 && /You/.test(await a2.locator('[data-testid="admins-card"] [data-testid="person-row"]', { hasText: "Second Admin" }).innerText()));
  // the second admin makes a course (so removing them has something to hand over)
  const cid = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.query("INSERT INTO courses (id, academy_id, created_by, title, description, is_published, course_type, created_at, updated_at) VALUES ($1,$2,$3,'Second admin course','x',1,'SELF_PACED',$4,$4)", [cid, academy.id, row.id, now]);

  // ---- suspend
  await a1.goto(`${BASE}/a/brightwave/admin/people`);
  await a1.locator('[data-testid="admins-card"] [data-testid="person-row"]', { hasText: "Second Admin" }).locator('button:has-text("Suspend")').click();
  await a1.waitForLoadState("networkidle");
  await a1.waitForTimeout(500);
  check("suspending an admin marks them suspended", (await db.query("SELECT is_active FROM users WHERE id=$1", [row.id])).rows[0].is_active === 0);
  const a2b = await newPage();
  check("a suspended admin can't sign in", !(await tryLogin(a2b, "brightwave", "second.admin@brightwave.example", PW)));
  await a1.goto(`${BASE}/a/brightwave/admin/people`);
  await a1.locator('[data-testid="admins-card"] [data-testid="person-row"]', { hasText: "Second Admin" }).locator('button:has-text("Reactivate")').click();
  await a1.waitForTimeout(800);
  check("and can be reactivated", (await db.query("SELECT is_active FROM users WHERE id=$1", [row.id])).rows[0].is_active === 1);

  // ---- remove: their course is handed over
  await a1.goto(`${BASE}/a/brightwave/admin/people`);
  a1.once("dialog", (d) => d.accept());
  await a1.locator('[data-testid="admins-card"] [data-testid="person-row"]', { hasText: "Second Admin" }).locator('button:has-text("Remove")').click();
  await a1.waitForTimeout(1500);
  check("removing an admin deletes the account", (await db.query("SELECT count(*)::int AS n FROM users WHERE id=$1", [row.id])).rows[0].n === 0);
  check("the course they made is kept and handed to the admin who removed them", (await db.query("SELECT created_by FROM courses WHERE id=$1", [cid])).rows[0]?.created_by === admin1.id);
  await a1.goto(`${BASE}/a/brightwave/admin/people`);
  check("the admins list is back to one", (await a1.locator('[data-testid="admins-card"] [data-testid="person-row"]').count()) === 1);

  // ---- an instructor can't add admins, even with a tampered form
  const ins = await newPage();
  check("an instructor signs in", await tryLogin(ins, "brightwave", "instructor@brightwave.example", "Password123!"));
  await ins.goto(`${BASE}/a/brightwave/instructor/learners`);
  await ins.waitForLoadState("networkidle");
  check("the instructor's form only offers Learner", (await ins.locator('select[name="role"] option').allInnerTexts()).join("|") === "Learner");
  await ins.evaluate(() => { const s = document.querySelector('select[name="role"]'); const o = document.createElement("option"); o.value = "ACADEMY_ADMIN"; o.text = "Admin"; s.appendChild(o); s.value = "ACADEMY_ADMIN"; });
  await ins.fill('input[name="name"]', "Sneaky");
  await ins.fill('input[name="email"]', "sneaky@brightwave.example");
  await ins.click('button:has-text("Add Person")');
  await ins.waitForSelector('[data-testid="add-user-error"]');
  check("a tampered form can't make an instructor add an admin", /only add learners/.test(await text(ins)) && (await db.query("SELECT count(*)::int AS n FROM users WHERE email='sneaky@brightwave.example'")).rows[0].n === 0);

  // ---- the cap
  const have = (await db.query("SELECT count(*)::int AS n FROM users WHERE academy_id=$1 AND role='ACADEMY_ADMIN'", [academy.id])).rows[0].n;
  for (let i = have; i < 10; i++) await db.query("INSERT INTO users (id, academy_id, role, name, email, password_hash, is_active, created_at) VALUES ($1,$2,'ACADEMY_ADMIN',$3,$4,'x',1,$5)", [crypto.randomUUID(), academy.id, `Filler ${i}`, `filler${i}@brightwave.example`, now]).catch(() => {});
  const full = (await db.query("SELECT count(*)::int AS n FROM users WHERE academy_id=$1 AND role='ACADEMY_ADMIN'", [academy.id])).rows[0].n;
  if (full >= 10) check("an academy can have at most 10 admins", /up to 10 admins/.test(await addPerson(a1, { name: "Eleventh", email: "eleventh@brightwave.example", role: "ACADEMY_ADMIN" })));
  else check("the admin cap test could set up its filler admins", false, String(full));

  // ---- another academy is untouched
  const rw = (await db.query("SELECT count(*)::int AS n FROM users u JOIN academies a ON a.id=u.academy_id WHERE a.slug='riverside' AND u.role='ACADEMY_ADMIN'")).rows[0].n;
  check("another academy's admins are untouched", rw === 1, String(rw));
} catch (e) {
  failures++;
  console.error("E2E ERROR", e);
} finally {
  await browser.close();
  await db.end();
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
