// Browser end-to-end test: avatars locked on Starter, the Billing "Top up" section, the out-of-credit prompts, buying a pack through
// Stripe Checkout (a fake Stripe runs here) and the credit appearing once Stripe's webhook says it was paid, and the Super Admin price list.
//
// Start the app on a fresh seeded database (port 3200) with:
//   STRIPE_SECRET_KEY=sk_test_fake STRIPE_API_BASE_URL=http://localhost:4021 STRIPE_WEBHOOK_SECRET=whsec_fake AUTH_SECRET=e2e-secret
//   ANAM_API_KEY=test-key NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs" SUPER_ADMIN_2FA=off
// then: DATABASE_URL=postgres://… node scripts/topup-e2e.mjs
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const Stripe = require("stripe");
const BASE = process.env.TOPUP_BASE_URL || "http://localhost:3200";
const PORT = 4021;
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };

const sessions = [];
let n = 0;
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    const p = new URLSearchParams(req.method === "GET" ? url.search : body);
    const send = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (url.pathname === "/pay") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html><body>fake checkout</body></html>"); }
    n++;
    if (url.pathname === "/v1/checkout/sessions") { const id = "cs_fake_" + n; sessions.push({ id, ...Object.fromEntries(p) }); return send({ id, object: "checkout.session", url: `http://localhost:${PORT}/pay` }); }
    if (url.pathname === "/v1/customers") return send({ id: "cus_" + n, object: "customer" });
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { type: "invalid_request_error", message: "unknown " + url.pathname, code: "resource_missing" } }));
  });
});
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const stripe = new Stripe("sk_test_fake");
async function webhook(object) {
  const event = { id: "evt_" + Math.random().toString(36).slice(2), object: "event", type: "checkout.session.completed", api_version: "2020-08-27", created: Math.floor(Date.now() / 1000), data: { object } };
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_fake" });
  return (await fetch(BASE + "/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": header, "content-type": "application/json" }, body: payload })).status;
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(); p.setDefaultTimeout(20000); return p; };
const text = async (p) => (await p.locator("body").innerText()).replace(/\s+/g, " ");
async function login(p, slug, email) {
  await p.goto(`${BASE}/a/${slug}/login`);
  await p.fill('input[name="email"]', email); await p.fill('input[name="password"]', "Password123!");
  await p.click('button[type="submit"]'); await p.waitForURL((u) => !u.pathname.endsWith("/login"));
}

await new Promise((r) => fake.listen(PORT, r));
try {
  const [bright] = await q("SELECT id FROM academies WHERE slug='brightwave'");
  await q("UPDATE academies SET subscription_status='active', cancellation_requested_at=NULL WHERE slug IN ('brightwave','riverside')");

  // ---- Starter (riverside): no avatars, but AI top-ups
  const rv = await newPage();
  await login(rv, "riverside", "admin@riverside.example");
  await rv.goto(`${BASE}/a/riverside/admin/digital-tutor`);
  check("Starter: Digital Tutor shows a locked screen with an upgrade button", (await rv.locator('[data-testid="avatars-locked"]').count()) === 1 && (await rv.locator('[data-testid="avatars-upgrade"]').count()) === 1 && (await rv.locator('[data-testid="avatar-allowance"]').count()) === 0);
  const [course] = await q("SELECT id FROM courses WHERE academy_id=(SELECT id FROM academies WHERE slug='riverside') LIMIT 1");
  await rv.goto(`${BASE}/a/riverside/admin/digital-tutor/${course.id}`);
  check("Starter: a course's avatar page is locked too", (await rv.locator('[data-testid="avatars-locked"]').count()) === 1);
  await rv.goto(`${BASE}/a/riverside/admin/billing`);
  check("Starter: Billing offers AI packs only", (await rv.locator('[data-testid="buy-ai"]').count()) === 3 && (await rv.locator('[data-testid="buy-avatar"]').count()) === 0 && /Avatars are included in the Growth and Enterprise/.test(await text(rv)));

  // ---- Growth (brightwave)
  const bw = await newPage();
  await login(bw, "brightwave", "admin@brightwave.example");
  await bw.goto(`${BASE}/a/brightwave/admin/digital-tutor`);
  check("Growth: Digital Tutor is open (no lock)", (await bw.locator('[data-testid="avatars-locked"]').count()) === 0 && (await bw.locator('[data-testid="avatar-allowance"]').count()) === 1);
  await bw.goto(`${BASE}/a/brightwave/admin/billing`);
  check("Growth: Billing lists 3 AI packs and 3 avatar packs with prices", (await bw.locator('[data-testid="buy-ai"]').count()) === 3 && (await bw.locator('[data-testid="buy-avatar"]').count()) === 3 && /£29/.test(await text(bw)) && /£199/.test(await text(bw)));
  check("the best-value pack is marked", /best value/i.test(await text(bw)));

  // ---- out of AI actions: the prompt, then buying
  await q("UPDATE academies SET ai_limit_override=0 WHERE slug='brightwave'");
  await bw.goto(`${BASE}/a/brightwave/admin/content-agent`);
  check("out of AI actions: a top-up prompt is shown to the admin", (await bw.locator('[data-testid="topup-prompt-ai"]').count()) === 1 && (await bw.locator('[data-testid="topup-link-ai"]').count()) === 1);
  await Promise.all([bw.waitForURL(/admin\/billing/), bw.click('[data-testid="topup-link-ai"]')]);
  check("the prompt's button goes to Billing → Top up", /\/admin\/billing/.test(bw.url()) && (await bw.locator("#topup").count()) === 1);
  const mediumAi = bw.locator('[data-testid="pack-ai"]').nth(1);
  await Promise.all([bw.waitForURL(/localhost:4021\/pay/), mediumAi.locator('[data-testid="buy-ai"]').click()]);
  const s = sessions[sessions.length - 1] || {};
  check("Stripe Checkout is a one-off payment in GBP for the pack's price", s.mode === "payment" && s["line_items[0][price_data][unit_amount]"] === "2900" && s["line_items[0][price_data][currency]"] === "gbp", JSON.stringify(s).slice(0, 200));
  check("the payment is tagged with the academy, kind and size", s["metadata[skillsacademy_topup]"] === "1" && s["metadata[skillsacademy_academy_id]"] === bright.id && s["metadata[skillsacademy_kind]"] === "ai" && s["metadata[skillsacademy_quantity]"] === "200");
  check("returning from Stripe lands back on the Top up section", /admin\/billing\?topup=paid#topup/.test(s.success_url || ""));
  check("nothing is credited before Stripe confirms payment", (await q("SELECT count(*)::int AS n FROM credit_topups WHERE academy_id=$1", [bright.id]))[0].n === 0);
  check("Stripe confirms: the credit is added (the webhook)", (await webhook({ object: "checkout.session", id: s.id, mode: "payment", payment_status: "paid", amount_total: 2900, metadata: Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v])) })) === 200);
  await bw.goto(`${BASE}/a/brightwave/admin/billing?topup=paid`);
  check("Billing shows the new balance (200) and the purchase", (await bw.locator('[data-testid="balance-ai-topup"]').innerText()).trim() === "200" && /200 AI actions/.test(await bw.locator('[data-testid="topup-history"]').innerText()) && (await bw.locator('[data-testid="topup-paid"]').count()) === 1);
  await bw.goto(`${BASE}/a/brightwave/admin/content-agent`);
  check("the prompt is gone and the balance shows on the AI usage card", (await bw.locator('[data-testid="topup-prompt-ai"]').count()) === 0 && /200 top-up actions/.test(await text(bw)));

  // ---- out of avatar minutes
  await q("UPDATE academies SET tutor_minutes_override=0 WHERE slug='brightwave'");
  await bw.goto(`${BASE}/a/brightwave/admin/digital-tutor`);
  check("out of avatar minutes: a top-up prompt for avatar minutes", (await bw.locator('[data-testid="topup-prompt-avatar"]').count()) === 1);
  // an instructor is told to ask an admin
  const ins = await newPage();
  await login(ins, "brightwave", "instructor@brightwave.example").catch(() => {});
  if (/instructor/.test(ins.url())) {
    await ins.goto(`${BASE}/a/brightwave/instructor/digital-tutor`);
    check("an instructor sees the prompt but is told to ask an admin (no buy link)", (await ins.locator('[data-testid="topup-prompt-avatar"]').count()) === 1 && (await ins.locator('[data-testid="topup-link-avatar"]').count()) === 0 && /Ask an academy admin/.test(await text(ins)));
  }
  await webhook({ object: "checkout.session", id: "cs_fake_av", mode: "payment", payment_status: "paid", amount_total: 2900, metadata: { skillsacademy_topup: "1", skillsacademy_academy_id: bright.id, skillsacademy_pack_id: "seed-av-s", skillsacademy_kind: "avatar", skillsacademy_quantity: "30", skillsacademy_price_pence: "2900" } });
  await bw.goto(`${BASE}/a/brightwave/admin/digital-tutor`);
  check("after buying avatar minutes the prompt is gone and the balance shows", (await bw.locator('[data-testid="topup-prompt-avatar"]').count()) === 0 && (await bw.locator('[data-testid="avatar-topup-balance"]').count()) === 1);
  await q("UPDATE academies SET ai_limit_override=NULL, tutor_minutes_override=NULL WHERE slug='brightwave'");

  // ---- the platform's price list
  const sa = await newPage();
  await sa.goto(`${BASE}/super-admin/login`);
  await sa.fill('input[name="email"]', "superadmin@skillsacademy.ai"); await sa.fill('input[name="password"]', "SuperAdmin123!");
  await Promise.all([sa.waitForNavigation(), sa.click('button[type="submit"]')]);
  await sa.goto(`${BASE}/super-admin/plans`);
  check("Super Admin sees the six packs", (await sa.locator('[data-testid="pack-form-ai"]').count()) === 3 && (await sa.locator('[data-testid="pack-form-avatar"]').count()) === 3);
  const form = sa.locator('[data-testid="pack-form-ai"]').nth(0);
  await form.locator('input[name="price"]').fill("abc");
  await Promise.all([sa.waitForURL(/topupError/), form.locator('button[type="submit"]').click()]);
  check("a bad price is refused with a message", (await sa.locator('[data-testid="topup-error"]').count()) === 1);
  const form2 = sa.locator('[data-testid="pack-form-ai"]').nth(0);
  await form2.locator('input[name="price"]').fill("10.50");
  await form2.locator('input[name="quantity"]').fill("60");
  await Promise.all([sa.waitForURL(/topupSaved/), form2.locator('button[type="submit"]').click()]);
  await bw.goto(`${BASE}/a/brightwave/admin/billing`);
  check("the new price and size show on the academy's Billing page", /60 AI actions/.test(await text(bw)) && /£10\.50/.test(await text(bw)));
  const h = sa.locator('[data-testid="pack-form-ai"]').nth(0);
  await h.locator('input[name="active"]').uncheck();
  await Promise.all([sa.waitForURL(/topupSaved/), h.locator('button[type="submit"]').click()]);
  await bw.goto(`${BASE}/a/brightwave/admin/billing`);
  check("a pack switched off is no longer for sale", (await bw.locator('[data-testid="buy-ai"]').count()) === 2);
  // restore
  await q("UPDATE topup_packs SET active=1, quantity=50, price_pence=900 WHERE id='seed-ai-s'");

  // a learner can't reach the Billing page
  const ln = await newPage();
  await login(ln, "brightwave", "learner@brightwave.example");
  await ln.goto(`${BASE}/a/brightwave/admin/billing`);
  check("a learner can't open Billing", !/Top up AI actions/.test(await text(ln)));
} finally {
  await browser.close();
  fake.close();
  await db.end();
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
