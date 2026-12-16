"use server";

// An academy admin buys a top-up pack: one Stripe Checkout payment. The credit is added by the Stripe webhook once the payment is
// confirmed (app/api/webhooks/stripe/route.ts), never by the redirect back, so closing the tab after paying loses nothing.
import { redirect } from "next/navigation";
import { Academies } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { getStripeClient, stripeErrorLine, describeStripeError } from "@/lib/stripe";
import { logIntegrationEvent } from "@/lib/integrationLog";
import { currentOrigin } from "@/lib/requestOrigin";
import { TopupPacks, TOPUP_LABEL, MIN_PACK_PENCE } from "@/lib/topups";
import { academyHasAvatars } from "@/lib/avatarAccess";
import { AVATAR_UPGRADE_MESSAGE } from "@/lib/planFeatures";

export type TopupState = { error?: string } | undefined;

export async function buyTopup(slug: string, packId: string, _prev: TopupState, _formData: FormData): Promise<TopupState> { // eslint-disable-line @typescript-eslint/no-unused-vars
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.byId(session.academyId!);
  if (!academy) return { error: "Academy not found." };
  const pack = await TopupPacks.byId(packId);
  if (!pack || !pack.active) return { error: "That pack isn't available any more. Refresh the page and choose again." };
  if (pack.kind === "avatar" && !(await academyHasAvatars(academy.id))) return { error: AVATAR_UPGRADE_MESSAGE };
  if (academy.cancellation_requested_at) return { error: "You've asked to cancel this academy, so nothing can be bought. Withdraw the cancellation request first." };
  const stripe = getStripeClient();
  if (!stripe) return { error: "Payments aren't set up yet on this platform — the platform administrator needs to add a Stripe API key first." };
  if (pack.price_pence < MIN_PACK_PENCE) return { error: "This pack's price is below the minimum card payment, so it can't be bought yet. Please contact the platform administrator." };

  const label = TOPUP_LABEL[pack.kind];
  const origin = await currentOrigin();
  const meta = {
    skillsacademy_topup: "1",
    skillsacademy_academy_id: academy.id,
    skillsacademy_pack_id: pack.id,
    skillsacademy_kind: pack.kind,
    skillsacademy_quantity: String(pack.quantity),
    skillsacademy_price_pence: String(pack.price_pence),
  };
  const create = (customer: string | undefined) =>
    stripe.checkout.sessions.create({
      mode: "payment",
      ...(customer ? { customer } : { customer_email: academy.contact_email }),
      line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: pack.price_pence, product_data: { name: `Top-up: ${pack.quantity} ${label.many} (${pack.name})`, description: `${academy.name} - added to your academy as soon as the payment is confirmed. Never expires.` } } }],
      success_url: `${origin}/a/${slug}/admin/billing?topup=paid#topup`,
      cancel_url: `${origin}/a/${slug}/admin/billing?topup=canceled#topup`,
      metadata: meta,
      payment_intent_data: { metadata: meta },
    });
  let url: string | null;
  try {
    let checkout;
    try {
      checkout = await create(academy.stripe_customer_id ?? undefined);
    } catch (err) {
      // A stored customer id from another Stripe mode/account: carry on without it (Stripe makes the customer from the e-mail).
      if (!/no such customer/i.test(describeStripeError(err).message)) throw err;
      checkout = await create(undefined);
    }
    url = checkout.url;
  } catch (err) {
    console.error(`[topup] stripe.checkout.sessions.create failed for academy ${academy.id} (${academy.slug}), pack ${pack.id}:`, err);
    await logIntegrationEvent({ kind: "stripe", level: "error", message: `Stripe refused to start a top-up checkout (academy ${academy.slug}, pack "${pack.name}" ${pack.kind}).`, detail: stripeErrorLine(err) });
    return { error: "Couldn't start checkout right now. Please try again shortly." };
  }
  if (!url) return { error: "Couldn't start checkout right now. Please try again shortly." };
  redirect(url);
}
