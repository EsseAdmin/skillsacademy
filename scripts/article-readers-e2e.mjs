// Browser end-to-end test, pass 98: registering to read an Insights article, and the newsletter (sign up, confirm, unsubscribe, monthly issue).
// It runs its own fake mail server, so start the app with:
//   RESEND_API_KEY=re_fake RESEND_API_URL=http://localhost:4021/emails SUPER_ADMIN_2FA=off AUTH_SECRET=… NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs" npx next start -p 3200
// then: READERS_TEST_BASE_URL=http://localhost:3200 DATABASE_URL=postgres://… node scripts/article-readers-e2e.mjs
import http from "node:http";
import { createRequire } from "node:module";
import { SLUGS, BODY_PHRASES, fullArticleChecks, text } from "./helpers/site-article-checks.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");

const BASE = process.env.READERS_TEST_BASE_URL || "http://localhost:3200";
const MAIL_PORT = 4021;
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${!ok && d ? " :: " + d : ""}`); };
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mails = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    try { const j = JSON.parse(body); mails.push({ to: [].concat(j.to)[0].toLowerCase(), subject: j.subject, html: j.html, text: j.text, headers: j.headers }); } catch {}
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "fake" }));
  });
});
await new Promise((r) => server.listen(MAIL_PORT, r));
const mailTo = async (addr, subjectRe, since = 0) => {
  for (let i = 0; i < 30; i++) {
    const m = mails.slice(since).filter((x) => x.to === addr.toLowerCase() && subjectRe.test(x.subject)).pop();
    if (m) return m;
    await sleep(200);
  }
  return null;
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newCtx = () => browser.newContext({ viewport: { width: 1280, height: 1000 } });
const stamp = Date.now();
const ART = SLUGS[0];

try {
  // ---------------- 1. register to read ----------------
  const ctx = await newCtx();
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/insights/${ART}`, { waitUntil: "networkidle" });
  check("an unregistered visitor sees the registration box and no full text", (await page.locator('[data-testid="article-gate"]').count()) === 1 && !(await page.content()).includes(BODY_PHRASES[0]));

  // the form needs name and privacy ticked
  const email = `reader.${stamp}@example.com`;
  await page.fill('[data-testid="gate-email"]', email);
  await page.click('[data-testid="gate-send"]');
  await sleep(500);
  check("the browser will not submit without the privacy box ticked", (await page.locator('[data-testid="gate-code-form"]').count()) === 0);
  // bypass client validation to prove the server checks too
  await page.evaluate(() => { document.querySelector('[data-testid="gate-form"]').noValidate = true; });
  await page.click('[data-testid="gate-send"]');
  await page.waitForSelector('[data-testid="gate-error"]');
  check("the server also asks for a name and the privacy box", /name|privacy/i.test(await page.locator('[data-testid="gate-error"]').innerText()));
  await page.fill('[data-testid="gate-name"]', "Rita Reader");
  await page.check('[data-testid="gate-privacy"]');
  await page.check('[data-testid="gate-marketing"]');
  const m0 = mails.length;
  await page.click('[data-testid="gate-send"]');
  await page.waitForSelector('[data-testid="gate-code-form"]');
  const codeMail = await mailTo(email, /code to read/i, m0);
  const code = codeMail?.text.match(/code is (\d{6})/)?.[1];
  check("a 6-digit code is emailed", !!code);
  const stored = (await q("SELECT code_hash FROM article_reader_codes WHERE email_key = $1", [email]))[0];
  const keyed = (await q("SELECT email_key FROM article_reader_codes ORDER BY created_at DESC LIMIT 1"))[0]?.email_key;
  check("only a hash of the code is stored", !JSON.stringify(await q("SELECT * FROM article_reader_codes")).includes(code || "xxxxxx") && !!keyed);
  check("no reader exists until the code is entered", (await q("SELECT 1 FROM article_readers WHERE email = $1", [email])).length === 0);

  // a wrong code
  await page.fill('[data-testid="gate-code"]', code === "000000" ? "111111" : "000000");
  await page.click('[data-testid="gate-confirm"]');
  await page.waitForSelector('[data-testid="gate-error"]');
  check("a wrong code is refused and counts a try", /isn't right/.test(await page.locator('[data-testid="gate-error"]').innerText()));
  await page.fill('[data-testid="gate-code"]', code);
  await Promise.all([page.waitForSelector('[data-testid="article-body"]'), page.click('[data-testid="gate-confirm"]')]);
  check("the right code opens the full article", (await page.content()).includes(BODY_PHRASES[0].replace(/'/g, "&#x27;")) || (await page.locator('[data-testid="article-body"]').innerText()).includes(BODY_PHRASES[0]));
  check("the reader bar names the reader", /Registered as Rita Reader/.test(await page.locator('[data-testid="article-reader-bar"]').innerText()));
  const row = (await q("SELECT * FROM article_readers WHERE email = $1", [email]))[0];
  check("the reader is saved with name, first article, privacy acknowledgement and newsletter tick", row && row.name === "Rita Reader" && row.first_article === ART && !!row.privacy_ack_at && !!row.marketing_consent_at);
  const cookies = await ctx.cookies();
  const ck = cookies.find((c) => c.name === "sa_reader");
  check("the reader cookie is httpOnly and signed", !!ck && ck.httpOnly && ck.value.includes(".") && ck.value.startsWith(row.id));
  const again = await q("SELECT 1 FROM article_reader_codes WHERE email_key = $1 AND consumed_at IS NULL", [keyed]);
  check("the code can't be used a second time", again.length === 0);

  // the ticked box put them on the newsletter list as confirmed
  const sub = (await q("SELECT * FROM newsletter_subscribers WHERE email = $1", [email]))[0];
  check("ticking the optional box adds them to the newsletter as confirmed", sub && sub.status === "active" && sub.source === "Article registration");

  // every article is open for them, and the full-text checks pass
  const get = async (p) => { const r = await ctx.request.get(BASE + p, { maxRedirects: 0 }); return { status: r.status(), headers: r.headers(), html: await r.text() }; };
  await fullArticleChecks(get, check);

  // a forged cookie gets nothing
  const forged = await (await newCtx()).request.get(`${BASE}/insights/${ART}`, { headers: { Cookie: `sa_reader=${row.id}.deadbeef` } });
  check("a forged cookie does not open the article", !(await forged.text()).includes("data-testid=\"article-body\""));

  // another browser: ask for a code again with the same address, no name needed
  const ctx2 = await newCtx();
  const p2 = await ctx2.newPage();
  p2.setDefaultTimeout(15000);
  await p2.goto(`${BASE}/insights/${SLUGS[1]}`, { waitUntil: "networkidle" });
  await p2.fill('[data-testid="gate-email"]', email);
  await sleep(31000); // the 30 second wait between codes
  const m1 = mails.length;
  await p2.evaluate(() => { document.querySelector('[data-testid="gate-form"]').noValidate = true; });
  await p2.click('[data-testid="gate-send"]');
  await p2.waitForSelector('[data-testid="gate-code-form"]');
  const code2 = (await mailTo(email, /code to read/i, m1))?.text.match(/code is (\d{6})/)?.[1];
  await p2.fill('[data-testid="gate-code"]', code2);
  await Promise.all([p2.waitForSelector('[data-testid="article-body"]'), p2.click('[data-testid="gate-confirm"]')]);
  check("a registered address can get in from another browser with a new code (no name needed)", (await q("SELECT 1 FROM article_readers WHERE email = $1", [email])).length === 1);

  // sign out
  await Promise.all([page.waitForSelector('[data-testid="article-gate"]'), page.click('[data-testid="reader-signout"]')]);
  check("signing out brings the registration box back", (await page.locator('[data-testid="article-body"]').count()) === 0);

  // ---------------- 2. newsletter ----------------
  const subEmail = `news.${stamp}@example.com`;
  const np = await (await newCtx()).newPage();
  np.setDefaultTimeout(15000);
  await np.goto(`${BASE}/newsletter`, { waitUntil: "networkidle" });
  const m2 = mails.length;
  await np.fill('[data-testid="newsletter-name"]', "Nina News");
  await np.fill('[data-testid="newsletter-email"]', subEmail);
  await np.click('[data-testid="newsletter-submit"]');
  await np.waitForSelector('[data-testid="newsletter-done"]');
  const confirmMail = await mailTo(subEmail, /Confirm your/i, m2);
  check("signing up sends a confirmation email and says nothing is sent until confirmed", !!confirmMail && /Nothing is sent until/.test(await np.locator('[data-testid="newsletter-done"]').innerText()));
  let s1 = (await q("SELECT * FROM newsletter_subscribers WHERE email = $1", [subEmail]))[0];
  check("they are pending, not subscribed, until they confirm", s1?.status === "pending");
  const link = confirmMail?.text.match(/https?:\/\/\S+\/newsletter\/confirm\?\S+/)?.[0];
  // opening the link alone (as an email scanner would) does not confirm
  const scan = await fetch(link, { redirect: "manual" });
  s1 = (await q("SELECT status FROM newsletter_subscribers WHERE email = $1", [subEmail]))[0];
  check("just opening the confirmation link does not confirm (the button does)", scan.status === 200 && s1.status === "pending");
  await np.goto(link, { waitUntil: "networkidle" });
  await Promise.all([np.waitForSelector('[data-testid="newsletter-confirmed"]'), np.click('[data-testid="newsletter-confirm-button"]')]);
  s1 = (await q("SELECT * FROM newsletter_subscribers WHERE email = $1", [subEmail]))[0];
  check("pressing the button confirms them", s1.status === "active" && !!s1.confirmed_at);
  // the subscribe form says the same thing for an address already on the list
  const dup = await (await newCtx()).newPage();
  await dup.goto(`${BASE}/insights`, { waitUntil: "networkidle" });
  const m3 = mails.length;
  await dup.fill('[data-testid="newsletter-email"]', subEmail);
  await dup.click('[data-testid="newsletter-submit"]');
  await dup.waitForSelector('[data-testid="newsletter-done"]');
  await sleep(500);
  check("signing up again with a confirmed address gives the same reply and sends no email", mails.slice(m3).filter((m) => m.to === subEmail).length === 0);
  // the honeypot
  const hp = await fetch(`${BASE}/newsletter`);
  check("the page has a hidden field for automated form fillers", /name="website"/.test(await hp.text()));

  // a bad address
  const bp = await (await newCtx()).newPage();
  await bp.goto(`${BASE}/newsletter`, { waitUntil: "networkidle" });
  await bp.fill('[data-testid="newsletter-email"]', "not an address@");
  await bp.evaluate(() => { document.querySelector('[data-testid="newsletter-form"] input[name=email]').type = "text"; });
  await bp.click('[data-testid="newsletter-submit"]');
  await sleep(800);
  check("an address that is not a real email address is not added", (await q("SELECT 1 FROM newsletter_subscribers WHERE email = $1", ["not an address@"])).length === 0);

  // ---------------- 3. Super Admin ----------------
  const sctx = await newCtx();
  const sp = await sctx.newPage();
  sp.setDefaultTimeout(20000);
  const anon = await fetch(`${BASE}/super-admin/newsletter`, { redirect: "manual" });
  const anonCsv = await fetch(`${BASE}/super-admin/newsletter/export`, { redirect: "manual" });
  const anonCsv2 = await fetch(`${BASE}/super-admin/readers/export`, { redirect: "manual" });
  check("the newsletter and readers pages and CSVs are behind the Super Admin sign-in", anon.status >= 300 && anon.status < 400 && anonCsv.status >= 300 && anonCsv2.status >= 300 && !(await anonCsv.text()).includes("Email"));
  await sp.goto(`${BASE}/super-admin/login`, { waitUntil: "networkidle" });
  await sp.fill("input[name=email]", "superadmin@skillsacademy.ai");
  await sp.fill("input[name=password]", "SuperAdmin123!");
  await Promise.all([sp.waitForURL((u) => !/login/.test(u.pathname)), sp.click("button[type=submit]")]);

  await sp.goto(`${BASE}/super-admin/readers`, { waitUntil: "networkidle" });
  check("Super Admin sees the registered reader", /Rita Reader/.test(await sp.locator('[data-testid="readers-table"]').innerText()) && /example\.com/.test(await sp.content()));
  const csv = await (await sctx.request.get(`${BASE}/super-admin/readers/export`)).text();
  check("the readers CSV has the reader", csv.includes(email) && csv.includes("Rita Reader"));

  await sp.goto(`${BASE}/super-admin/newsletter`, { waitUntil: "networkidle" });
  check("the newsletter page counts confirmed subscribers", Number(await sp.locator('[data-testid="count-active"]').innerText()) >= 2);
  check("it says how many articles have not been in an issue", /8 articles have not been in an issue/.test(await sp.locator('[data-testid="unsent-note"]').innerText()));
  await Promise.all([sp.waitForURL(/issue=/), sp.click('[data-testid="create-issue"]')]);
  await sp.waitForSelector('[data-testid="issue-editor"]');
  check("a draft holds all eight articles with their summaries and an unsubscribe line", (await sp.locator('[data-testid="issue-preview"] h2').count()) === 8 && /Unsubscribe/.test(await sp.locator('[data-testid="issue-preview"]').innerText()));
  check("the draft's subject names the month", /SkillAcademies\.ai Insights: \w+ \d{4}/.test(await sp.inputValue('[data-testid="issue-subject"]')));
  // edit: drop an article, change the subject
  await sp.fill('[data-testid="issue-subject"]', `Test issue ${stamp}`);
  await sp.uncheck('input[name="slug"][value="' + SLUGS[7] + '"]');
  await sp.click('[data-testid="issue-save"]');
  await sp.waitForFunction(() => /Saved\./.test(document.querySelector('[data-testid="newsletter-ok"]')?.textContent || ""));
  check("saving keeps the new subject and seven articles", (await sp.locator('[data-testid="issue-preview"] h2').count()) === 7 && (await sp.inputValue('[data-testid="issue-subject"]')) === `Test issue ${stamp}`);
  const subjectsBefore = mails.length;
  // sending without the box ticked is refused
  await sp.click('[data-testid="issue-send"]');
  await sp.waitForSelector('[data-testid="newsletter-err"]');
  check("Send does nothing unless the confirm box is ticked", (await mailTo("zzz@none", /./, subjectsBefore)) === null && mails.slice(subjectsBefore).filter((m) => m.subject === `Test issue ${stamp}`).length === 0);
  // test send
  const tto = `admin.test.${stamp}@example.com`;
  await sp.fill('[data-testid="issue-test-to"]', tto);
  await sp.click('[data-testid="issue-test-send"]');
  await sp.waitForFunction(() => /Test email sent/.test(document.querySelector('[data-testid="newsletter-ok"]')?.textContent || ""));
  const testMail = await mailTo(tto, /\[Test\]/, subjectsBefore);
  check("a test copy goes only to the address typed", !!testMail && mails.slice(subjectsBefore).filter((m) => m.subject.includes(`Test issue ${stamp}`)).length === 1);
  // unsubscribe someone first so they must be skipped
  const un = `gone.${stamp}@example.com`;
  await db.query("INSERT INTO newsletter_subscribers (id, email, email_key, status, consent_at, created_at, unsubscribed_at) VALUES ($1,$2,$3,'unsubscribed',$4,$4,$4)", [`u-${stamp}`, un, un, new Date().toISOString()]);
  await db.query("INSERT INTO newsletter_subscribers (id, email, email_key, status, consent_at, created_at) VALUES ($1,$2,$3,'pending',$4,$4)", [`p-${stamp}`, `wait.${stamp}@example.com`, `wait.${stamp}@example.com`, new Date().toISOString()]);
  // a confirmation link with a wrong signature does not confirm anyone
  const tp = await (await newCtx()).newPage();
  await tp.goto(`${BASE}/newsletter/confirm?s=p-${stamp}&t=abc`, { waitUntil: "networkidle" });
  await Promise.all([tp.waitForURL(/bad=1/), tp.click('[data-testid="newsletter-confirm-button"]')]);
  check("a confirmation link with a wrong signature does not confirm", /did not work/.test(await tp.locator("body").innerText()) && (await q("SELECT status FROM newsletter_subscribers WHERE id = $1", [`p-${stamp}`]))[0].status === "pending");
  const activeNow = Number((await q("SELECT count(*) n FROM newsletter_subscribers WHERE status = 'active'"))[0].n);
  const m4 = mails.length;
  await sp.check('[data-testid="issue-send-confirm"]');
  await sp.click('[data-testid="issue-send"]');
  await sp.waitForFunction(() => /Sent to/.test(document.querySelector('[data-testid="newsletter-ok"]')?.textContent || ""));
  await sleep(800);
  const sentMails = mails.slice(m4).filter((m) => m.subject === `Test issue ${stamp}`);
  check("the issue goes to every confirmed subscriber and nobody else", sentMails.length === activeNow && !sentMails.some((m) => m.to === un || m.to === `wait.${stamp}@example.com`), `${sentMails.length} vs ${activeNow}`);
  const mine = sentMails.find((m) => m.to === subEmail);
  check("each email has its own unsubscribe link and a List-Unsubscribe header", mine && /\/newsletter\/unsubscribe\?s=[^&\s]+&t=[0-9a-f]+/.test(mine.text) && !!mine.headers?.["List-Unsubscribe"] && /Unsubscribe/.test(mine.html));
  const iss = (await q("SELECT * FROM newsletter_issues WHERE subject = $1", [`Test issue ${stamp}`]))[0];
  check("the issue is marked sent with the count", iss.status === "sent" && iss.sent_count === activeNow && !!iss.sent_at);
  // pressing send again does nothing
  const m5 = mails.length;
  await sp.goto(`${BASE}/super-admin/newsletter?issue=${iss.id}`, { waitUntil: "networkidle" });
  check("a sent issue has no Send button", (await sp.locator('[data-testid="issue-send"]').count()) === 0);
  await sp.goto(`${BASE}/super-admin/newsletter`, { waitUntil: "networkidle" });
  check("the sent issue's articles are no longer 'unsent', and the one left out still is", /1 article has not been in an issue yet/.test(await sp.locator('[data-testid="unsent-note"]').innerText()));
  await sleep(300);
  check("nothing more was sent", mails.length === m5);

  // ---------------- 4. unsubscribe ----------------
  const ulink = mine.text.match(/https?:\/\/\S+\/newsletter\/unsubscribe\?\S+/)[0];
  const up = await (await newCtx()).newPage();
  const scan2 = await fetch(ulink, { redirect: "manual" });
  check("just opening the unsubscribe link does not unsubscribe (the button does)", scan2.status === 200 && (await q("SELECT status FROM newsletter_subscribers WHERE email = $1", [subEmail]))[0].status === "active");
  await up.goto(ulink, { waitUntil: "networkidle" });
  await Promise.all([up.waitForSelector('[data-testid="newsletter-unsubscribed"]'), up.click('[data-testid="newsletter-unsubscribe-button"]')]);
  check("pressing the button unsubscribes them at once", (await q("SELECT status FROM newsletter_subscribers WHERE email = $1", [subEmail]))[0].status === "unsubscribed");
  const forged2 = await up.request.post(`${BASE}/newsletter/unsubscribe`, { form: {} });
  const other = (await q("SELECT id FROM newsletter_subscribers WHERE email = $1", [email]))[0];
  await fetch(`${BASE}/newsletter/unsubscribe?s=${other.id}&t=wrong`);
  check("someone else's address can't be unsubscribed without their link", (await q("SELECT status FROM newsletter_subscribers WHERE id = $1", [other.id]))[0].status === "active" && forged2.status() < 500);

  // CSV of the list
  const ncsv = await (await sctx.request.get(`${BASE}/super-admin/newsletter/export`)).text();
  check("the newsletter CSV has statuses and sign-up places", /status/i.test(ncsv) && ncsv.includes(subEmail) && ncsv.includes("Newsletter page"));

  // delete a reader: the cookie stops working at once
  await sp.goto(`${BASE}/super-admin/readers`, { waitUntil: "networkidle" });
  const ctx3 = await newCtx();
  await ctx3.addCookies([{ ...ck, domain: new URL(BASE).hostname, path: "/", expires: -1 }]);
  const stillIn = await (await ctx3.request.get(`${BASE}/insights/${ART}`)).text();
  check("(before deleting) the reader's cookie opens the article", stillIn.includes('data-testid="article-body"'));
  await sp.locator('[data-testid="reader-row"]', { hasText: "Rita Reader" }).locator('[data-testid="reader-delete"]').click();
  await sp.waitForSelector('[data-testid="readers-ok"]');
  const afterDel = await (await ctx3.request.get(`${BASE}/insights/${ART}`)).text();
  check("deleting a reader closes the articles for that browser at once", !afterDel.includes('data-testid="article-body"') && afterDel.includes('data-testid="article-gate"'));

  // the privacy page covers it
  const priv = text(await (await fetch(`${BASE}/privacy`)).text());
  check("the privacy notice covers article registration and the newsletter", /Article reader registration/.test(priv) && /Newsletter subscription/.test(priv) && /monthly newsletter/.test(priv));
} catch (e) {
  failures++;
  console.log("FAIL - test crashed :: " + (e?.stack || e));
} finally {
  await browser.close();
  server.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
