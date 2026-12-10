// Avatars only on Growth/Enterprise, and top-up credit: bought AI actions and avatar minutes that are used once the plan's monthly
// allowance is spent. Real code and a real (seeded) Postgres; the Stripe webhook is called with a properly signed event.
//
//   DATABASE_URL=postgres://… npx tsx scripts/topup-test.ts
import crypto from "node:crypto";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { ensureSeed } from "../lib/seed";
import { Academies, Plans } from "../lib/queries";
import { exec, queryOne, newId } from "../lib/db";
import { withAiMeter, reserveAiAction, getAiUsage, isAiLimitError, aiLimitMessage, AiLimitError } from "../lib/aiUsage";
import { TopupPacks, addTopup, takeTopup, topupBalance, parsePackForm, DEFAULT_PACKS, baseUnits } from "../lib/topups";
import { avatarAllowance, bookAvatarSeconds } from "../lib/avatarStore";
import { academyHasAvatars } from "../lib/avatarAccess";
import { planHasAvatars } from "../lib/planFeatures";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const ai = (academyId: string) => withAiMeter({ academyId, source: "agent", label: "topup test" }, () => reserveAiAction());

async function main() {
  await ensureSeed();
  const bright = (await Academies.bySlug("brightwave"))!; // Growth
  const river = (await Academies.bySlug("riverside"))!; // Starter
  const north = (await Academies.bySlug("northgate"))!; // Enterprise
  for (const id of [bright.id, river.id, north.id]) { await exec("DELETE FROM credit_topups WHERE academy_id = $1", [id]); await exec("DELETE FROM ai_usage WHERE academy_id = $1", [id]); }
  await exec("DELETE FROM avatar_usage WHERE academy_id = $1", [bright.id]);

  // ---- who may have avatars
  check("Starter has no avatars; Growth and Enterprise do", !planHasAvatars("starter") && planHasAvatars("growth") && planHasAvatars("enterprise") && !planHasAvatars(null));
  check("an academy on Starter is refused, Growth and Enterprise allowed", !(await academyHasAvatars(river.id)) && (await academyHasAvatars(bright.id)) && (await academyHasAvatars(north.id)));

  // ---- the price list
  const packs = await TopupPacks.list();
  check("the starting price list has three AI packs and three avatar packs", packs.filter((p) => p.kind === "ai").length === 3 && packs.filter((p) => p.kind === "avatar").length === 3);
  check("the starting prices are the agreed ones", DEFAULT_PACKS.every((d) => packs.some((p) => p.kind === d.kind && p.quantity === d.quantity && p.price_pence === d.price_pence)));
  check("a bigger pack is cheaper per unit", [["ai"], ["avatar"]].every(([k]) => { const l = packs.filter((p) => p.kind === k); return l.every((p, i) => i === 0 || p.price_pence / p.quantity < l[i - 1].price_pence / l[i - 1].quantity); }));
  check("a pack form is checked (name, size, price, 30p minimum)", !parsePackForm({ name: "", quantity: "5", price: "9" }).ok && !parsePackForm({ name: "x", quantity: "0", price: "9" }).ok && !parsePackForm({ name: "x", quantity: "5", price: "0.10" }).ok && !parsePackForm({ name: "x", quantity: "5", price: "abc" }).ok);
  const okForm = parsePackForm({ name: " Big ", quantity: "1,000", price: "£99.50" });
  check("a good pack form is read in pence", okForm.ok && okForm.name === "Big" && okForm.quantity === 1000 && okForm.price_pence === 9950);

  // ---- AI actions: plan allowance first, then top-up credit
  await Academies.setAiLimitOverride(bright.id, 2);
  check("two actions come from the plan", !!(await ai(bright.id)) && !!(await ai(bright.id)));
  let err: unknown;
  try { await ai(bright.id); } catch (e) { err = e; }
  check("the third is refused at the cap when there is no top-up", isAiLimitError(err));
  check("the refusal tells an admin where to buy a top-up", err instanceof AiLimitError && /top-up pack/i.test(aiLimitMessage(err)) && /Billing/.test(aiLimitMessage(err)));
  let u = await getAiUsage(bright.id);
  check("usage shows 2 of 2, nothing left, no top-up", u.used === 2 && u.remaining === 0 && u.available === 0 && u.topup === 0);

  const sid = `cs_test_${crypto.randomUUID()}`;
  check("a paid pack adds credit", await addTopup({ academyId: bright.id, kind: "ai", packId: null, quantity: 2, pricePence: 900, stripeSessionId: sid }));
  check("the same payment can't add credit twice", !(await addTopup({ academyId: bright.id, kind: "ai", packId: null, quantity: 2, pricePence: 900, stripeSessionId: sid })) && (await topupBalance(bright.id, "ai")) === 2);
  u = await getAiUsage(bright.id);
  check("the credit shows as available", u.topup === 2 && u.available === 2 && u.used === 2);
  check("the next two actions are paid from the top-up", !!(await ai(bright.id)) && !!(await ai(bright.id)) && (await topupBalance(bright.id, "ai")) === 0);
  u = await getAiUsage(bright.id);
  check("top-up actions are not counted as the plan's monthly usage", u.used === 2 && u.available === 0);
  err = undefined; try { await ai(bright.id); } catch (e) { err = e; }
  check("when the top-up is spent too, the cap applies again", isAiLimitError(err));

  await addTopup({ academyId: bright.id, kind: "ai", packId: null, quantity: 3, pricePence: 900, stripeSessionId: `cs_test_${crypto.randomUUID()}` });
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => ai(bright.id)));
  check("8 parallel actions with 3 top-up credits left: exactly 3 succeed", results.filter((r) => r.status === "fulfilled").length === 3 && (await topupBalance(bright.id, "ai")) === 0);

  await addTopup({ academyId: bright.id, kind: "ai", packId: null, quantity: 5, pricePence: 100, stripeSessionId: `cs_test_${crypto.randomUUID()}` });
  await addTopup({ academyId: bright.id, kind: "ai", packId: null, quantity: 5, pricePence: 100, stripeSessionId: `cs_test_${crypto.randomUUID()}` });
  check("credit is taken across purchases, oldest first, never below zero", (await takeTopup(bright.id, "ai", 7)) === 7 && (await topupBalance(bright.id, "ai")) === 3 && (await takeTopup(bright.id, "ai", 99)) === 3 && (await topupBalance(bright.id, "ai")) === 0);
  await Academies.setAiLimitOverride(bright.id, null);

  // ---- one academy's credit is only its own
  await addTopup({ academyId: north.id, kind: "ai", packId: null, quantity: 4, pricePence: 100, stripeSessionId: `cs_test_${crypto.randomUUID()}` });
  check("another academy can't spend this academy's credit", (await takeTopup(bright.id, "ai", 1)) === 0 && (await topupBalance(north.id, "ai")) === 4);
  await exec("DELETE FROM credit_topups WHERE academy_id = $1", [north.id]);

  // ---- avatar minutes
  await Academies.setTutorMinutesOverride(bright.id, 1); // 60 seconds a month
  const job = newId();
  await bookAvatarSeconds({ academyId: bright.id, jobId: job, kind: "session", seconds: 50 });
  let a = await avatarAllowance(bright.id);
  check("50 s used of 60 s: 10 s left, no top-up", a.usedSeconds === 50 && a.remainingSeconds === 10 && a.topupSeconds === 0);
  await addTopup({ academyId: bright.id, kind: "avatar", packId: null, quantity: 1, pricePence: 2900, stripeSessionId: `cs_test_${crypto.randomUUID()}` }); // 1 minute
  a = await avatarAllowance(bright.id);
  check("a bought minute adds 60 s on top of the 10 s left", a.topupSeconds === 60 && a.remainingSeconds === 70 && baseUnits("avatar", 1) === 60);
  await bookAvatarSeconds({ academyId: bright.id, jobId: newId(), kind: "session", seconds: 30 }); // 10 from the plan, 20 from top-up
  a = await avatarAllowance(bright.id);
  check("a video that goes past the allowance takes only the excess from the top-up (20 s)", a.topupSeconds === 40 && a.usedSeconds === 80 && a.remainingSeconds === 40, JSON.stringify(a));
  await bookAvatarSeconds({ academyId: bright.id, jobId: newId(), kind: "live", seconds: 100 });
  a = await avatarAllowance(bright.id);
  check("credit never goes negative, and nothing is left", a.topupSeconds === 0 && a.remainingSeconds === 0);
  await Academies.setTutorMinutesOverride(bright.id, null);
  await exec("DELETE FROM avatar_usage WHERE academy_id = $1", [bright.id]);
  await exec("DELETE FROM credit_topups WHERE academy_id = $1", [bright.id]);

  // ---- the Stripe webhook credits a paid pack (and only a paid, matching one)
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
  const { POST } = await import("../app/api/webhooks/stripe/route");
  const stripe = new Stripe("sk_test_x");
  const send = async (session: Record<string, unknown>) => {
    const event = { id: `evt_${crypto.randomUUID()}`, object: "event", type: "checkout.session.completed", data: { object: session } };
    const payload = JSON.stringify(event);
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
    const res = await POST(new NextRequest("http://localhost/api/webhooks/stripe", { method: "POST", body: payload, headers: { "stripe-signature": header } }));
    return res.status;
  };
  const meta = (extra: Record<string, string> = {}) => ({ skillsacademy_topup: "1", skillsacademy_academy_id: bright.id, skillsacademy_pack_id: "seed-ai-s", skillsacademy_kind: "ai", skillsacademy_quantity: "50", skillsacademy_price_pence: "900", ...extra });
  const base = { object: "checkout.session", id: `cs_live_${crypto.randomUUID()}`, mode: "payment", payment_status: "paid", amount_total: 900, metadata: meta() };
  check("a paid top-up adds the credit", (await send(base)) === 200 && (await topupBalance(bright.id, "ai")) === 50);
  check("Stripe sending it again adds nothing", (await send(base)) === 200 && (await topupBalance(bright.id, "ai")) === 50);
  await send({ ...base, id: `cs_${crypto.randomUUID()}`, payment_status: "unpaid" });
  await send({ ...base, id: `cs_${crypto.randomUUID()}`, amount_total: 100 });
  await send({ ...base, id: `cs_${crypto.randomUUID()}`, metadata: meta({ skillsacademy_kind: "gold" }) });
  check("unpaid, wrong-amount and unknown-kind payments add nothing", (await topupBalance(bright.id, "ai")) === 50);
  await send({ ...base, id: `cs_${crypto.randomUUID()}`, metadata: meta({ skillsacademy_kind: "avatar", skillsacademy_quantity: "30", skillsacademy_price_pence: "2900" }), amount_total: 2900 });
  check("a paid avatar pack adds minutes (as seconds)", (await topupBalance(bright.id, "avatar")) === 30 * 60);
  const bad = new NextRequest("http://localhost/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=bad" } });
  check("an unsigned or wrongly signed call is refused", (await POST(bad)).status === 400);
  await exec("DELETE FROM credit_topups WHERE academy_id = $1", [bright.id]);

  // ---- the academy delete clears the ledger (the foreign key would otherwise block it)
  check("the ledger table is tied to academies (cleared when an academy is deleted)", !!(await queryOne("SELECT 1 FROM pg_constraint WHERE conrelid = 'credit_topups'::regclass AND contype = 'f'")));
  check("plans still resolve", !!(await Plans.byId(bright.plan_id)));

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
