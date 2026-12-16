// Top-ups: extra AI actions and avatar minutes an academy buys once its plan's monthly allowance is spent.
//
//  - Packs (topup_packs) are what the academy can buy: a size and a price in pence (GBP), per kind ("ai" = AI actions, "avatar" = avatar
//    video minutes). The Super Admin edits them under Subscription Plans -> Top-up packs.
//  - A purchase becomes one row in credit_topups (the ledger). Credit never expires. `quantity` is what was bought in the pack's own unit
//    (actions or minutes); `remaining` is what is left in the base unit (actions, or SECONDS for avatars).
//  - The monthly allowance is always spent first. Top-up credit is used only for what goes beyond it, oldest purchase first.
//  - The Stripe webhook adds the credit when Checkout is paid; the unique stripe_session_id makes that safe to repeat.
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";

export type TopupKind = "ai" | "avatar";
export const TOPUP_KINDS: TopupKind[] = ["ai", "avatar"];
export const isTopupKind = (v: unknown): v is TopupKind => v === "ai" || v === "avatar";

export const TOPUP_LABEL: Record<TopupKind, { one: string; many: string; unit: string }> = {
  ai: { one: "AI action", many: "AI actions", unit: "AI actions" },
  avatar: { one: "avatar minute", many: "avatar minutes", unit: "avatar minutes" },
};

/** Stripe's card minimum (30p) is the floor for a pack price, so a pack can always be paid for. */
export const MIN_PACK_PENCE = 30;
export const MAX_PACK_PENCE = 500_000;
export const MAX_PACK_QUANTITY = 100_000;

export interface TopupPack {
  id: string;
  kind: TopupKind;
  name: string;
  quantity: number;
  price_pence: number;
  active: number;
  sort_order: number;
  created_at: string;
}

/** The starting price list (GBP). Super Admin can change every figure. */
export const DEFAULT_PACKS: { kind: TopupKind; name: string; quantity: number; price_pence: number }[] = [
  { kind: "ai", name: "Small", quantity: 50, price_pence: 900 },
  { kind: "ai", name: "Medium", quantity: 200, price_pence: 2900 },
  { kind: "ai", name: "Large", quantity: 500, price_pence: 5900 },
  { kind: "avatar", name: "Small", quantity: 30, price_pence: 2900 },
  { kind: "avatar", name: "Medium", quantity: 100, price_pence: 7900 },
  { kind: "avatar", name: "Large", quantity: 300, price_pence: 19900 },
];

export const money = (pence: number) => `£${(pence / 100).toFixed(pence % 100 === 0 ? 0 : 2)}`;
/** "£0.18 per AI action" - for comparing packs. */
export function perUnit(pack: Pick<TopupPack, "kind" | "quantity" | "price_pence">): string {
  const each = pack.price_pence / 100 / Math.max(1, pack.quantity);
  const label = TOPUP_LABEL[pack.kind].one;
  return `£${each.toFixed(2)} per ${label}`;
}
/** Units in the base unit that one pack adds: actions, or seconds. */
export const baseUnits = (kind: TopupKind, quantity: number) => (kind === "avatar" ? quantity * 60 : quantity);

export function parsePackForm(raw: { name: unknown; quantity: unknown; price: unknown }): { ok: true; name: string; quantity: number; price_pence: number } | { ok: false; error: string } {
  const name = String(raw.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) return { ok: false, error: "Give the pack a name." };
  const q = String(raw.quantity ?? "").trim().replace(/,/g, "");
  if (!/^\d{1,6}$/.test(q) || parseInt(q, 10) < 1 || parseInt(q, 10) > MAX_PACK_QUANTITY) return { ok: false, error: `Enter how many are in the pack (1 to ${MAX_PACK_QUANTITY.toLocaleString("en-GB")}).` };
  const priceText = String(raw.price ?? "").trim().replace(/[£,\s]/g, "");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(priceText)) return { ok: false, error: "Enter the price in pounds, for example 29 or 29.50." };
  const pence = Math.round(parseFloat(priceText) * 100);
  if (pence < MIN_PACK_PENCE) return { ok: false, error: "The price must be at least £0.30 (the smallest card payment)." };
  if (pence > MAX_PACK_PENCE) return { ok: false, error: "That price is too high for one card payment (£5,000 at most)." };
  return { ok: true, name, quantity: parseInt(q, 10), price_pence: pence };
}

export const TopupPacks = {
  async list(kind?: TopupKind, activeOnly = false): Promise<TopupPack[]> {
    return queryAll<TopupPack>(
      `SELECT * FROM topup_packs WHERE ($1::text IS NULL OR kind = $1) AND ($2::int = 0 OR active = 1) ORDER BY kind, sort_order, price_pence`,
      [kind ?? null, activeOnly ? 1 : 0]
    );
  },
  async byId(id: string): Promise<TopupPack | undefined> {
    return queryOne<TopupPack>("SELECT * FROM topup_packs WHERE id = $1", [id]);
  },
  async create(kind: TopupKind, p: { name: string; quantity: number; price_pence: number }): Promise<void> {
    const next = (await queryOne<{ n: number }>("SELECT COALESCE(max(sort_order), 0) + 1 AS n FROM topup_packs WHERE kind = $1", [kind]))?.n ?? 1;
    await exec("INSERT INTO topup_packs (id, kind, name, quantity, price_pence, active, sort_order, created_at) VALUES ($1,$2,$3,$4,$5,1,$6,$7)", [newId(), kind, p.name, p.quantity, p.price_pence, next, nowIso()]);
  },
  async update(id: string, p: { name: string; quantity: number; price_pence: number; active: boolean }): Promise<void> {
    await exec("UPDATE topup_packs SET name = $1, quantity = $2, price_pence = $3, active = $4 WHERE id = $5", [p.name, p.quantity, p.price_pence, p.active ? 1 : 0, id]);
  },
};

export interface TopupPurchase {
  id: string;
  academy_id: string;
  pack_id: string | null;
  kind: TopupKind;
  quantity: number;
  remaining: number;
  price_pence: number;
  stripe_session_id: string | null;
  source: string;
  created_at: string;
}

/** Credit left, in the base unit (AI actions, or avatar seconds). */
export async function topupBalance(academyId: string, kind: TopupKind): Promise<number> {
  const r = await queryOne<{ n: string }>("SELECT COALESCE(sum(remaining), 0) AS n FROM credit_topups WHERE academy_id = $1 AND kind = $2", [academyId, kind]);
  return Number(r?.n ?? 0);
}

/**
 * Adds a purchase to the ledger. Returns false when this Stripe Checkout session was already credited (a repeated webhook),
 * so the same payment can never add credit twice.
 */
export async function addTopup(p: { academyId: string; kind: TopupKind; packId: string | null; quantity: number; pricePence: number; stripeSessionId: string | null; source?: "stripe" | "grant" }): Promise<boolean> {
  const rows = await queryAll<{ id: string }>(
    `INSERT INTO credit_topups (id, academy_id, pack_id, kind, quantity, remaining, price_pence, stripe_session_id, source, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
    [newId(), p.academyId, p.packId, p.kind, p.quantity, baseUnits(p.kind, p.quantity), p.pricePence, p.stripeSessionId, p.source ?? "stripe", nowIso()]
  );
  return rows.length > 0;
}

/**
 * Takes up to `amount` (base unit) from the academy's credit, oldest purchase first, and returns how much was actually taken.
 * Each step is one atomic statement, so two requests can never spend the same credit.
 */
export async function takeTopup(academyId: string, kind: TopupKind, amount: number): Promise<number> {
  let need = Math.max(0, Math.floor(amount));
  let taken = 0;
  for (let guard = 0; need > 0 && guard < 50; guard++) {
    const row = await queryOne<{ taken: number }>(
      `WITH pick AS (
         SELECT id, remaining FROM credit_topups WHERE academy_id = $1 AND kind = $2 AND remaining > 0 ORDER BY created_at, id LIMIT 1 FOR UPDATE
       )
       UPDATE credit_topups t SET remaining = t.remaining - LEAST(t.remaining, $3) FROM pick WHERE t.id = pick.id RETURNING LEAST(pick.remaining, $3)::int AS taken`,
      [academyId, kind, need]
    );
    if (!row) {
      // Either nothing is left, or a parallel request took the row we were about to lock: look again once before giving up.
      if ((await topupBalance(academyId, kind)) <= 0) break;
      continue;
    }
    taken += row.taken;
    need -= row.taken;
  }
  return taken;
}

export async function recentTopups(academyId: string, limit = 10): Promise<TopupPurchase[]> {
  return queryAll<TopupPurchase>("SELECT * FROM credit_topups WHERE academy_id = $1 ORDER BY created_at DESC LIMIT $2", [academyId, limit]);
}
