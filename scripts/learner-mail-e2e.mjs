// Browser end-to-end test: admins and instructors emailing learners, unsubscribe, and the Promote tools (share links, QR codes,
// promotion emails, public share buttons). It runs its own fake mail server, so the app under test must be started on a SEEDED
// database with:
//   RESEND_API_KEY=re_fake RESEND_API_URL=http://localhost:4021/emails SUPER_ADMIN_2FA=off AUTH_SECRET=… npx next start -p 3195
// then: MAIL_TEST_BASE_URL=http://localhost:3195 DATABASE_URL=postgres://… node scripts/learner-mail-e2e.mjs
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");

const BASE = process.env.MAIL_TEST_BASE_URL || "http://localhost:3195";
const MAIL_PORT = 4021;
const SLUG = "brightwave";
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${!ok && d ? " :: " + d : ""}`); };
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

// ---- fake Resend ----
const mails = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    try { const j = JSON.parse(body); mails.push({ to: [].concat(j.to)[0], subject: j.subject, html: j.html, text: j.text, reply_to: j.reply_to, headers: j.headers }); } catch {}
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "fake" }));
  });
});
await new Promise((r) => server.listen(MAIL_PORT, r));
const mailsTo = (set, since = 0) => mails.slice(since).filter((m) => set.has(m.to.toLowerCase()));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(); p.setDefaultTimeout(15000); return p; };
async function login(page, email) {
  await page.goto(`${BASE}/a/${SLUG}/login`, { waitUntil: "networkidle" });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', "Password123!");
  await Promise.all([page.waitForURL(/\/(admin|instructor|learner)/, { timeout: 20000 }), page.click('form button[type="submit"]')]);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const academy = (await q("SELECT id FROM academies WHERE slug = $1", [SLUG]))[0];
  const adminU = (await q("SELECT id, email, name FROM users WHERE academy_id = $1 AND role = 'ACADEMY_ADMIN' LIMIT 1", [academy.id]))[0];
  const instrU = (await q("SELECT id, email, name FROM users WHERE academy_id = $1 AND role = 'INSTRUCTOR' LIMIT 1", [academy.id]))[0];
  const courses = await q("SELECT id, title FROM courses WHERE academy_id = $1 AND is_published = 1 ORDER BY title", [academy.id]);
  const [A, B] = courses;
  const now = new Date().toISOString();
  // The instructor teaches course A only.
  await db.query("UPDATE courses SET created_by = $1 WHERE id = $2", [instrU.id, A.id]);
  await db.query("UPDATE courses SET created_by = $1 WHERE id = $2", [adminU.id, B.id]);
  await db.query("DELETE FROM course_instructors WHERE instructor_id = $1 AND course_id <> $2", [instrU.id, A.id]);

  // Extra learners: L1 on A; L2 on A but unsubscribed; L3 on nothing; L4 unverified self-registered on A; L5 inactive on A.
  const stamp = Date.now();
  const mk = async (tag, o = {}) => {
    const id = `ml-${tag}-${stamp}`;
    await db.query("INSERT INTO users (id, academy_id, role, name, email, password_hash, email_verified_at, created_at, self_registered, email_unsubscribed_at, is_active) VALUES ($1,$2,'LEARNER',$3,$4,'x',$5,$6,$7,$8,$9)",
      [id, academy.id, `Lena ${tag}`, `ml-${tag}-${stamp}@gmail.com`, o.unverified ? null : now, now, o.selfReg ? 1 : 0, o.unsub ? now : null, o.inactive ? 0 : 1]);
    if (o.on) await db.query("INSERT INTO enrollments (id, academy_id, course_id, learner_id, payment_status, enrolled_at) VALUES ($1,$2,$3,$4,'free',$5)", [`en-${tag}-${stamp}`, academy.id, o.on, id, now]);
    return { id, email: `ml-${tag}-${stamp}@gmail.com` };
  };
  const L1 = await mk("one", { on: A.id }), L2 = await mk("two", { on: A.id, unsub: true }), L3 = await mk("three"),
        L4 = await mk("four", { on: A.id, selfReg: true, unverified: true }), L5 = await mk("five", { on: A.id, inactive: true });
  const other = (await q("SELECT id FROM academies WHERE slug = 'riverside'"))[0];
  await db.query("INSERT INTO users (id, academy_id, role, name, email, password_hash, email_verified_at, created_at) VALUES ($1,$2,'LEARNER','Rival Learner',$3,'x',$4,$4)", [`ml-other-${stamp}`, other.id, `ml-other-${stamp}@gmail.com`, now]);

  const emails = async (sql, p) => new Set((await q(sql, p)).map((r) => r.email.toLowerCase()));
  const excludedAlways = new Set([L4.email, L5.email]);
  const allLearners = await emails("SELECT email FROM users WHERE academy_id = $1 AND role = 'LEARNER'", [academy.id]);
  const expectAcademy = new Set([...allLearners].filter((e) => !excludedAlways.has(e) && e !== L2.email.toLowerCase()));
  const onA = await emails("SELECT u.email FROM enrollments e JOIN users u ON u.id = e.learner_id WHERE e.course_id = $1 AND e.payment_status <> 'unpaid'", [A.id]);
  const expectCourseA = new Set([...onA].filter((e) => !excludedAlways.has(e)));
  const expectNotOnA = new Set([...expectAcademy].filter((e) => !onA.has(e)));
  const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

  const admin = await newPage();
  await login(admin, adminU.email);
  check("the admin menu has Email learners and Promote", (await admin.locator(`a[href="/a/${SLUG}/admin/messages"]`).count()) > 0 && (await admin.locator(`a[href="/a/${SLUG}/admin/promote"]`).count()) > 0);

  // ----- admin: the whole academy -----
  await admin.goto(`${BASE}/a/${SLUG}/admin/messages`, { waitUntil: "networkidle" });
  await admin.waitForFunction(() => /will receive this/.test(document.querySelector('[data-testid="audience-count"]')?.textContent || ""));
  const shownCount = Number(/(\d+) learners?/.exec(await admin.locator('[data-testid="audience-count"]').innerText())[1]);
  check("the screen counts who will receive a whole-academy email", shownCount === expectAcademy.size, `${shownCount} vs ${expectAcademy.size}`);
  // test send goes to me only
  await admin.fill('[data-testid="subject"]', "Welcome back to term two");
  await admin.fill('[data-testid="body"]', "Hello everyone.\n\nNew lessons are live <b>today</b>.");
  let at = mails.length;
  await admin.click('[data-testid="send-test"]');
  await admin.waitForSelector('[data-testid="msg-info"]');
  await sleep(300);
  check("a test goes only to the sender, marked [Test]", mails.length - at === 1 && mails[at].to === adminU.email && /^\[Test\] /.test(mails[at].subject), JSON.stringify(mails.slice(at).map((m) => m.to)));
  // real send, two-step
  at = mails.length;
  await admin.click('[data-testid="send-review"]');
  check("sending asks for a second click first", await admin.locator('[data-testid="send-confirm"]').isVisible() && mails.length === at);
  await admin.click('[data-testid="send-now"]');
  await admin.waitForSelector('[data-testid="msg-sent"]');
  await sleep(400);
  const sent1 = mails.slice(at);
  check("everyone eligible got the email, and only them", sameSet(new Set(sent1.map((m) => m.to.toLowerCase())), expectAcademy), `${sent1.length} sent`);
  check("an unsubscribed learner is skipped for a whole-academy email", !sent1.some((m) => m.to.toLowerCase() === L2.email.toLowerCase()));
  check("an unverified self-registered learner is never emailed", !sent1.some((m) => m.to.toLowerCase() === L4.email.toLowerCase()));
  check("an inactive learner and another academy's learner are not emailed", !sent1.some((m) => m.to.toLowerCase() === L5.email.toLowerCase() || m.to.startsWith("ml-other-")));
  const one = sent1.find((m) => m.to.toLowerCase() === L1.email.toLowerCase());
  check("each email greets the learner by first name and signs off with the sender", /Hi Lena,/.test(one.text) && one.text.includes(adminU.name));
  check("the message text is shown safely (HTML in it is escaped)", one.html.includes("&lt;b&gt;today&lt;/b&gt;") && !one.html.includes("<b>today</b>"));
  check("replies go to the sender", one.reply_to === adminU.email);
  const unsubUrl = /(https?:\/\/\S+\/unsubscribe\?\S+)/.exec(one.text)?.[1];
  check("every email has its own unsubscribe link", !!unsubUrl && new Set(sent1.map((m) => /unsubscribe\?u=([^&\s]+)/.exec(m.text)?.[1])).size === sent1.length);
  check("every email carries a List-Unsubscribe header matching its link", sent1.every((m) => { const h = m.headers?.["List-Unsubscribe"] || ""; const u = /unsubscribe\?u=([^&\s]+)/.exec(m.text)?.[1]; return h.startsWith("<http") && !!u && h.includes(`u=${u}`); }));
  const row = (await q("SELECT * FROM learner_messages WHERE academy_id = $1 ORDER BY created_at DESC LIMIT 1", [academy.id]))[0];
  check("the send is recorded in the history", row.recipient_count === expectAcademy.size && row.sent_count === expectAcademy.size && row.scope === "academy" && row.sender_id === adminU.id);
  await admin.reload({ waitUntil: "networkidle" });
  check("the history table lists it", /Welcome back to term two/.test(await admin.locator('[data-testid="message-history"]').innerText()));

  // ----- admin: one course (includes the unsubscribed learner, a message about their own course) -----
  await admin.selectOption('[data-testid="audience"]', `course:${A.id}`);
  await admin.waitForFunction(() => /will receive this/.test(document.querySelector('[data-testid="audience-count"]')?.textContent || ""));
  await admin.fill('[data-testid="subject"]', "Assignment due Friday");
  await admin.fill('[data-testid="body"]', "Please hand in by Friday.");
  at = mails.length;
  await admin.click('[data-testid="send-review"]');
  await admin.click('[data-testid="send-now"]');
  await admin.waitForSelector('[data-testid="msg-sent"]');
  await sleep(400);
  const sent2 = mails.slice(at);
  check("a course email reaches exactly that course's learners", sameSet(new Set(sent2.map((m) => m.to.toLowerCase())), expectCourseA), `${sent2.length} vs ${expectCourseA.size}`);
  check("…including one who unsubscribed from announcements (it is about their course)", sent2.some((m) => m.to.toLowerCase() === L2.email.toLowerCase()));

  // ----- unsubscribe -----
  const u3 = mails.find((m) => m.to.toLowerCase() === L1.email.toLowerCase());
  const link = /(https?:\/\/\S+\/unsubscribe\?\S+)/.exec(u3.text)[1];
  const anon = await newPage();
  await anon.goto(link, { waitUntil: "networkidle" });
  check("the unsubscribe link opens a confirmation page, it does not act on its own", await anon.locator('[data-testid="unsub-button"]').isVisible() && (await q("SELECT email_unsubscribed_at FROM users WHERE id = $1", [L1.id]))[0].email_unsubscribed_at === null);
  await anon.click('[data-testid="unsub-button"]');
  await anon.waitForSelector('[data-testid="unsub-done"]');
  check("confirming unsubscribes the learner", (await q("SELECT email_unsubscribed_at FROM users WHERE id = $1", [L1.id]))[0].email_unsubscribed_at !== null);
  await anon.goto(link.replace(/t=[0-9a-f]+/, "t=00000000000000000000000000000000"), { waitUntil: "networkidle" });
  check("a link with a wrong signature is refused", (await anon.locator('[data-testid="unsub-invalid"]').count()) === 1);
  await admin.goto(`${BASE}/a/${SLUG}/admin/messages`, { waitUntil: "networkidle" });
  await admin.waitForFunction(() => /will receive this/.test(document.querySelector('[data-testid="audience-count"]')?.textContent || ""));
  const newCount = Number(/(\d+) learners?/.exec(await admin.locator('[data-testid="audience-count"]').innerText())[1]);
  check("the whole-academy count drops by one after the unsubscribe", newCount === expectAcademy.size - 1, `${newCount}`);

  // ----- instructor -----
  const ins = await newPage();
  await login(ins, instrU.email);
  await ins.goto(`${BASE}/a/${SLUG}/instructor/messages`, { waitUntil: "networkidle" });
  const opts = await ins.locator('[data-testid="audience"] option').allInnerTexts();
  check("an instructor's choices are only their own courses, with no whole-academy option", opts.length >= 1 && !opts.some((o) => /Everyone/.test(o)) && opts.some((o) => o.includes(A.title)) && !opts.some((o) => o.includes(B.title)), JSON.stringify(opts));
  await ins.waitForFunction(() => /will receive this/.test(document.querySelector('[data-testid="audience-count"]')?.textContent || ""));
  await ins.fill('[data-testid="subject"]', "A note from your instructor");
  await ins.fill('[data-testid="body"]', "Office hours move to Thursday.");
  at = mails.length;
  await ins.click('[data-testid="send-review"]');
  await ins.click('[data-testid="send-now"]');
  await ins.waitForSelector('[data-testid="msg-sent"]');
  await sleep(400);
  check("an instructor's email reaches their course's learners, replies to the instructor", sameSet(new Set(mails.slice(at).map((m) => m.to.toLowerCase())), expectCourseA) && mails[at].reply_to === instrU.email);
  // forged choices are refused by the server
  const forge = async (value) => {
    await ins.locator('[data-testid="audience"]').evaluate((el, v) => { const o = document.createElement("option"); o.value = v; o.textContent = "forged"; el.appendChild(o); }, value);
    await ins.selectOption('[data-testid="audience"]', value);
    await ins.waitForTimeout(600);
  };
  for (const [name, value, re] of [["the whole academy", "academy", /Only an academy admin/], ["someone else's course", `course:${B.id}`, /only email learners on courses you teach/]]) {
    await ins.goto(`${BASE}/a/${SLUG}/instructor/messages`, { waitUntil: "networkidle" });
    await ins.fill('[data-testid="subject"]', "Forged"); await ins.fill('[data-testid="body"]', "Forged");
    await forge(value);
    at = mails.length;
    await ins.locator('[data-testid="message-form"]').evaluate((f) => { f.noValidate = true; });
    await ins.locator('[data-testid="message-form"]').evaluate((f) => { const i = document.createElement("input"); i.type = "hidden"; i.name = "intent"; i.value = "send"; f.appendChild(i); f.requestSubmit(); });
    await ins.waitForSelector('[data-testid="msg-error"]');
    check(`a forged request for ${name} is refused by the server`, re.test(await ins.locator('[data-testid="msg-error"]').innerText()) && mails.length === at, await ins.locator('[data-testid="msg-error"]').innerText());
  }
  check("an instructor's history shows only their own sends", !/Welcome back to term two/.test(await (async () => { await ins.goto(`${BASE}/a/${SLUG}/instructor/messages`, { waitUntil: "networkidle" }); return ins.locator('[data-testid="message-history"]').innerText(); })()));
  check("an instructor cannot open the admin Promote page", await (async () => { await ins.goto(`${BASE}/a/${SLUG}/admin/promote`, { waitUntil: "networkidle" }); return /login/.test(ins.url()); })());

  // ----- Promote: links and QR codes -----
  await admin.goto(`${BASE}/a/${SLUG}/admin/promote`, { waitUntil: "networkidle" });
  check("Promote lists the courses with a public link each", (await admin.locator('[data-testid="promote-course"]').count()) >= courses.length);
  const row0 = admin.locator('[data-testid="promote-course"]').filter({ hasText: A.title }).first();
  const plain = await row0.locator('[data-testid="course-link"]').inputValue();
  check("the plain link is the course's public page", plain.endsWith(`/a/${SLUG}/courses/${A.id}`), plain);
  await admin.fill('[data-testid="tag-source"]', "newsletter");
  await admin.fill('[data-testid="tag-medium"]', "email");
  await admin.fill('[data-testid="tag-campaign"]', "spring launch");
  const tagged = await row0.locator('[data-testid="course-link"]').inputValue();
  const tu = new URL(tagged);
  check("campaign tags are added to the link", tu.searchParams.get("utm_source") === "newsletter" && tu.searchParams.get("utm_medium") === "email" && tu.searchParams.get("utm_campaign") === "spring launch", tagged);
  await row0.locator("details summary").first().click().catch(() => {});
  const modLink = await row0.locator('[data-testid="module-link"]').first().inputValue().catch(() => "");
  const modCount = (await q("SELECT count(*)::int AS n FROM course_modules WHERE course_id = $1", [A.id]))[0].n;
  check("a module link points at its place on the course page", modCount > 0 && /#module-[A-Za-z0-9_-]+$/.test(modLink) && modLink.includes("utm_source=newsletter"), `${modCount} modules, ${modLink}`);
  await admin.waitForFunction(() => [...document.querySelectorAll('[data-testid="qr-image"]')].every((i) => i.complete));
  check("the QR code image loads", await row0.locator('[data-testid="qr-image"]').evaluate((i) => i.naturalWidth > 0));
  const qrRes = await admin.evaluate(async (u) => { const r = await fetch(u); const b = new Uint8Array(await r.arrayBuffer()); return { s: r.status, t: r.headers.get("content-type"), sig: Array.from(b.slice(0, 4)) }; }, `/api/a/${SLUG}/qr?course=${A.id}&download=1`);
  check("the QR download is a PNG", qrRes.s === 200 && qrRes.t === "image/png" && qrRes.sig.join() === "137,80,78,71");
  const anonQr = await anon.request.get(`${BASE}/api/a/${SLUG}/qr?course=${A.id}`);
  check("a visitor can't fetch a QR code", anonQr.status() === 403);
  const insQr = await ins.request.get(`${BASE}/api/a/${SLUG}/qr?course=${A.id}`);
  check("an instructor can't either (admin only)", insQr.status() === 403);
  const badQr = await admin.evaluate(async (u) => (await fetch(u)).status, `/api/a/${SLUG}/qr?course=not-a-course`);
  check("a QR code for an unknown course is refused", badQr === 404);

  // ----- Promote: email a course -----
  await admin.goto(`${BASE}/a/${SLUG}/admin/promote?course=${A.id}`, { waitUntil: "networkidle" });
  await admin.waitForFunction(() => /will receive this/.test(document.querySelector('[data-testid="promo-form"] [data-testid="audience-count"]')?.textContent || ""));
  const promoCount = Number(/(\d+) learners?/.exec(await admin.locator('[data-testid="promo-form"] [data-testid="audience-count"]').innerText())[1]);
  check("the promotion goes to learners not yet on the course (minus unsubscribed)", promoCount === [...expectNotOnA].filter((e) => e !== L1.email.toLowerCase()).length, `${promoCount} vs ${expectNotOnA.size}`);
  check("the subject and message start from the course's own details", /now open at/.test(await admin.locator('[data-testid="promo-form"] [data-testid="subject"]').inputValue()) && (await admin.locator('[data-testid="promo-form"] [data-testid="body"]').inputValue()).length > 10);
  // Promotion is a Growth/Enterprise feature: if the academy drops to Starter while the page is open, the server refuses the send.
  const growthPlan = (await q("SELECT plan_id FROM academies WHERE id = $1", [academy.id]))[0].plan_id;
  const starterPlan = (await q("SELECT id FROM subscription_plans WHERE key = 'starter'"))[0].id;
  await db.query("UPDATE academies SET plan_id = $1 WHERE id = $2", [starterPlan, academy.id]);
  at = mails.length;
  await admin.click('[data-testid="promo-form"] [data-testid="send-review"]');
  await admin.click('[data-testid="promo-form"] [data-testid="send-now"]');
  await admin.waitForSelector('[data-testid="promo-form"] [data-testid="msg-error"]');
  check("a promotion is refused by the server on a Starter plan", /Growth and Enterprise/.test(await admin.locator('[data-testid="promo-form"] [data-testid="msg-error"]').innerText()) && mails.length === at);
  const qrStarter = await admin.evaluate(async (u) => (await fetch(u)).status, `/api/a/${SLUG}/qr?course=${A.id}`);
  check("the QR route is closed on a Starter plan", qrStarter === 403);
  const pubStarter = await newPage();
  await pubStarter.goto(`${BASE}/a/${SLUG}/courses/${A.id}`, { waitUntil: "networkidle" });
  check("share buttons are hidden on a Starter plan's public course page", (await pubStarter.locator('[data-testid="share-buttons"]').count()) === 0);
  await admin.goto(`${BASE}/a/${SLUG}/admin/promote`, { waitUntil: "networkidle" });
  check("the Promote page shows an upgrade prompt on a Starter plan, with Email learners still open", (await admin.locator('[data-testid="promote-locked"]').count()) === 1 && (await admin.locator('[data-testid="promote-links"]').count()) === 0 && /Upgrade from Billing/.test(await admin.locator('[data-testid="promote-upgrade"]').innerText()));
  await admin.goto(`${BASE}/a/${SLUG}/admin/messages`, { waitUntil: "networkidle" });
  check("…and Email learners is still available on a Starter plan", await admin.locator('[data-testid="message-form"]').isVisible());
  await db.query("UPDATE academies SET plan_id = $1 WHERE id = $2", [growthPlan, academy.id]);
  await admin.goto(`${BASE}/a/${SLUG}/admin/promote?course=${A.id}`, { waitUntil: "networkidle" });
  await admin.waitForFunction(() => /will receive this/.test(document.querySelector('[data-testid="promo-form"] [data-testid="audience-count"]')?.textContent || ""));
  at = mails.length;
  await admin.click('[data-testid="promo-form"] [data-testid="send-review"]');
  await admin.click('[data-testid="promo-form"] [data-testid="send-now"]');
  await admin.waitForSelector('[data-testid="promo-form"] [data-testid="msg-sent"]');
  await sleep(400);
  const promo = mails.slice(at);
  const promoSet = new Set(promo.map((m) => m.to.toLowerCase()));
  check("nobody already on the course gets the promotion", ![...promoSet].some((e) => onA.has(e)) && promo.length === promoCount);
  check("the promotion has a button to the course page tagged as email", /courses\/[^"]+\?utm_source=email&amp;utm_medium=email&amp;utm_campaign=promo-/.test(promo[0].html) || /courses\/\S+utm_source=email/.test(promo[0].text));
  check("…and is logged as a promotion", (await q("SELECT kind FROM learner_messages ORDER BY created_at DESC LIMIT 1"))[0].kind === "promotion");

  // ----- public course page: share buttons and module anchors -----
  const pub = await newPage();
  await pub.goto(`${BASE}/a/${SLUG}/courses/${A.id}`, { waitUntil: "networkidle" });
  check("the public course page has share buttons", await pub.locator('[data-testid="share-buttons"]').isVisible());
  const hrefs = {};
  for (const n of ["facebook", "linkedin", "x", "whatsapp", "email"]) hrefs[n] = await pub.locator(`[data-testid="share-${n}"]`).getAttribute("href");
  check("each button opens its network's share screen with the course link", /facebook\.com\/sharer/.test(hrefs.facebook) && /linkedin\.com\/sharing/.test(hrefs.linkedin) && /twitter\.com\/intent\/tweet/.test(hrefs.x) && /wa\.me/.test(hrefs.whatsapp) && /^mailto:/.test(hrefs.email));
  check("each link carries its own campaign tag", decodeURIComponent(hrefs.facebook).includes("utm_source=facebook") && decodeURIComponent(hrefs.linkedin).includes("utm_source=linkedin") && decodeURIComponent(hrefs.x).includes("utm_source=x"));
  check("the course's modules have anchors for module links", (await pub.locator('[id^="module-"]').count()) === modCount, `${await pub.locator('[id^="module-"]').count()} vs ${modCount}`);
  check("a copy-link button is present", await pub.locator('[data-testid="share-copy"]').isVisible());
} catch (err) {
  failures++;
  console.log("FAIL - exception", err instanceof Error ? err.stack : err);
} finally {
  await browser.close();
  server.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
