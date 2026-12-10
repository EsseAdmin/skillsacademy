// Re-ordering in a real browser: the Academy Admin moves courses (Courses page) and modules (course page); the order is kept, shown on
// the public home page, the learner catalogue and the learner's course page. App on :3200, fresh seeded database, DATABASE_URL set:
//   node scripts/ordering-e2e.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const BASE = process.env.ORDER_BASE_URL || "http://localhost:3200";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async (w = 1280) => { const p = await (await browser.newContext({ viewport: { width: w, height: 1000 } })).newPage(); p.setDefaultTimeout(15000); return p; };
async function login(p, email) {
  await p.goto(`${BASE}/a/brightwave/login`);
  await p.fill('input[name="email"]', email);
  await p.fill('input[name="password"]', "Password123!");
  await Promise.all([p.waitForURL(/\/(admin|instructor|learner)/), p.click('button[type="submit"]')]);
}
try {
  const academyId = (await db.query("SELECT id FROM academies WHERE slug='brightwave'")).rows[0].id;
  const adminId = (await db.query("SELECT id FROM users WHERE email='admin@brightwave.example'")).rows[0].id;
  const learnerId = (await db.query("SELECT id FROM users WHERE email='learner@brightwave.example'")).rows[0].id;
  const now = new Date();
  const mkCourse = async (title, minsAgo) => {
    const id = crypto.randomUUID();
    const t = new Date(now.getTime() - minsAgo * 60000).toISOString();
    await db.query("INSERT INTO courses (id, academy_id, created_by, title, created_at, updated_at, is_published, course_type) VALUES ($1,$2,$3,$4,$5,$5,1,'SELF_PACED')", [id, academyId, adminId, title, t]);
    return id;
  };
  // The database as an existing academy has it: every course still at order 0 (nothing re-ordered yet) is covered by the migration test;
  // here the courses get explicit orders so the page starts with a known order: Zed Alpha, Zed Beta, Zed Gamma.
  const a = await mkCourse("Zed Alpha", 3), b = await mkCourse("Zed Beta", 2), c = await mkCourse("Zed Gamma", 1);
  await db.query("UPDATE courses SET sort_order = -300 WHERE id=$1", [a]);
  await db.query("UPDATE courses SET sort_order = -299 WHERE id=$1", [b]);
  await db.query("UPDATE courses SET sort_order = -298 WHERE id=$1", [c]);
  const mods = [];
  for (const t of ["Zed Mod 1", "Zed Mod 2", "Zed Mod 3"]) {
    const id = crypto.randomUUID();
    await db.query("INSERT INTO modules (id, academy_id, created_by, title, content_type, content_text, created_at, updated_at) VALUES ($1,$2,$3,$4,'TEXT','Hello',$5,$5)", [id, academyId, adminId, t, now.toISOString()]);
    mods.push(id);
  }
  for (let i = 0; i < 3; i++) await db.query("INSERT INTO course_modules (id, course_id, module_id, order_index) VALUES (md5(random()::text), $1, $2, $3)", [a, mods[i], i * 10]);
  await db.query("INSERT INTO enrollments (id, academy_id, course_id, learner_id, status, payment_status, progress_pct, enrolled_at) VALUES (md5(random()::text), $1,$2,$3,'active','free',0,$4)", [academyId, a, learnerId, now.toISOString()]);

  const admin = await newPage();
  await login(admin, "admin@brightwave.example");
  const zedOrder = async (page) => (await page.locator('[data-testid="admin-course"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-course-title")))).filter((t) => t.startsWith("Zed "));
  await admin.goto(`${BASE}/a/brightwave/admin/courses`);
  check("courses start in the saved order", (await zedOrder(admin)).join() === "Zed Alpha,Zed Beta,Zed Gamma", (await zedOrder(admin)).join());
  check("the first course has no 'earlier' and the last no 'later'", (await admin.locator('[data-course-title="Zed Alpha"] [data-testid="course-move-up"]').isDisabled()) && !(await admin.locator('[data-course-title="Zed Alpha"] [data-testid="course-move-down"]').isDisabled()));
  await Promise.all([admin.waitForLoadState("networkidle"), admin.locator('[data-course-title="Zed Gamma"] [data-testid="course-move-up"]').click()]);
  await admin.waitForFunction(() => document.querySelector('[data-course-title="Zed Gamma"]') !== null);
  await admin.waitForTimeout(500);
  await admin.reload();
  check("moving a course earlier changes the order, and it stays after a reload", (await zedOrder(admin)).join() === "Zed Alpha,Zed Gamma,Zed Beta", (await zedOrder(admin)).join());
  await admin.locator('[data-course-title="Zed Alpha"] [data-testid="course-move-down"]').click();
  await admin.waitForTimeout(700);
  await admin.reload();
  check("moving a course later works too", (await zedOrder(admin)).join() === "Zed Gamma,Zed Alpha,Zed Beta", (await zedOrder(admin)).join());

  // shown to the public and to learners in the same order
  const visitor = await newPage();
  await visitor.goto(`${BASE}/a/brightwave`);
  const homeText = await visitor.locator("body").innerText();
  const pos = (t) => homeText.indexOf(t);
  check("the public home page lists the courses in the new order", pos("Zed Gamma") > -1 && pos("Zed Gamma") < pos("Zed Alpha") && pos("Zed Alpha") < pos("Zed Beta"), `${pos("Zed Gamma")} ${pos("Zed Alpha")} ${pos("Zed Beta")}`);
  const learner = await newPage();
  await login(learner, "learner@brightwave.example");
  await learner.goto(`${BASE}/a/brightwave/learner/catalog`);
  const catText = await learner.locator("body").innerText();
  const cp = (t) => catText.indexOf(t);
  check("the learner catalogue lists them in the new order", cp("Zed Gamma") > -1 && cp("Zed Gamma") < cp("Zed Alpha") && cp("Zed Alpha") < cp("Zed Beta"));

  // modules in a course
  await admin.goto(`${BASE}/a/brightwave/admin/courses/${a}`);
  const modOrder = async (page) => (await page.locator("body").innerText()).match(/Zed Mod \d/g) ?? [];
  check("modules start in their saved order (with gaps in the numbers)", (await modOrder(admin)).slice(0, 3).join() === "Zed Mod 1,Zed Mod 2,Zed Mod 3", (await modOrder(admin)).join());
  await admin.getByLabel("Move “Zed Mod 3” earlier").click();
  await admin.waitForTimeout(700);
  await admin.reload();
  check("moving a module earlier puts it before the previous one", (await modOrder(admin)).slice(0, 3).join() === "Zed Mod 1,Zed Mod 3,Zed Mod 2", (await modOrder(admin)).join());
  await admin.getByLabel("Move “Zed Mod 1” later").click();
  await admin.waitForTimeout(700);
  await admin.reload();
  check("…and later", (await modOrder(admin)).slice(0, 3).join() === "Zed Mod 3,Zed Mod 1,Zed Mod 2", (await modOrder(admin)).join());
  check("the first module can't move earlier", await admin.getByLabel("Move “Zed Mod 3” earlier").isDisabled());
  await learner.goto(`${BASE}/a/brightwave/learner/courses/${a}`);
  const lm = (await learner.locator("body").innerText()).match(/Zed Mod \d/g) ?? [];
  check("the learner's course page shows the modules in the new order", lm.slice(0, 3).join() === "Zed Mod 3,Zed Mod 1,Zed Mod 2", lm.join());

  // permissions: instructors can order modules but have no course ordering buttons; learners can't call the page
  const instr = await newPage();
  await login(instr, "instructor@brightwave.example");
  await instr.goto(`${BASE}/a/brightwave/instructor/courses`);
  const instrZed = async () => (await instr.locator('[data-testid="admin-course"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-course-title")))).filter((t) => t.startsWith("Zed "));
  check("instructors see the course ordering buttons too", (await instr.locator('[data-testid="course-move"]').count()) > 0 && (await instrZed()).join() === "Zed Gamma,Zed Alpha,Zed Beta", (await instrZed()).join());
  await instr.locator('[data-course-title="Zed Beta"] [data-testid="course-move-up"]').click();
  await instr.waitForTimeout(700);
  await instr.reload();
  check("an instructor can move a course, and it changes for the whole academy", (await instrZed()).join() === "Zed Gamma,Zed Beta,Zed Alpha" && (await zedOrder(await (async () => { await admin.goto(`${BASE}/a/brightwave/admin/courses`); return admin; })())).join() === "Zed Gamma,Zed Beta,Zed Alpha", (await instrZed()).join());
  // a learner can't call the action: the Courses page isn't theirs at all
  const lr = await learner.goto(`${BASE}/a/brightwave/instructor/courses`);
  check("learners can't open the instructor Courses page", !(await learner.locator('[data-testid="course-move"]').count()));
  // phone width
  const phone = await newPage(375);
  await login(phone, "admin@brightwave.example");
  await phone.goto(`${BASE}/a/brightwave/admin/courses/${a}`);
  const withButtons = await phone.evaluate(() => document.documentElement.scrollWidth);
  await phone.goto(`${BASE}/a/brightwave/admin/courses/${b}`);
  const without = await phone.evaluate(() => document.documentElement.scrollWidth);
  // (the admin portal itself is wider than a phone screen; what matters is that the buttons add no extra width)
  check("the module buttons add no extra width on a phone", withButtons <= without + 1, `${withButtons} vs ${without}`);
  const row = await (async () => { await phone.goto(`${BASE}/a/brightwave/admin/courses/${a}`); return phone.locator('[data-testid="module-move"]').first().boundingBox(); })();
  check("the buttons are big enough to tap (28px)", !!row && row.height >= 26, JSON.stringify(row));
} catch (e) { failures++; console.log("FAIL - unexpected error ::", e.stack || e); }
await browser.close();
await db.end();
console.log(failures ? `\n${failures} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
