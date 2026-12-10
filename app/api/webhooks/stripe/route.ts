import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripeClient } from "@/lib/stripe";
import { Academies, SubscriptionInvoices, StripeWebhookEvents } from "@/lib/queries";
import { logIntegrationEvent } from "@/lib/integrationLog";
import { addTopup, isTopupKind } from "@/lib/topups";

// Real subscription billing events land here. Explicitly Node runtime (not
// Edge) for the same reason as app/api/resolve-domain/route.ts — keeps this
// route on a predictable runtime regardless of deployment target.
export const runtime = "nodejs";

// Maps a Stripe Subscription's own status onto this app's simpler
// subscription_status vocabulary (trialing | active | past_due | canceled)
// used throughout the billing UI. Stripe's 'incomplete'/'incomplete_expired'/
// 'unpaid'/'paused' states all collapse to 'past_due' here — the important
// distinction the UI needs is "is access currently paid for", not every
// nuance of why it currently isn't.
function mapSubscriptionStatus(stripeStatus: Stripe.Subscription.Status): string {
  switch (stripeStatus) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "canceled":
      return "canceled";
    default:
      return "past_due";
  }
}

async function findAcademyForCustomer(customerId: string | Stripe.Customer | Stripe.DeletedCustomer | null) {
  if (!customerId) return undefined;
  const id = typeof customerId === "string" ? customerId : customerId.id;
  return Academies.byStripeCustomerId(id);
}

/**
 * A paid top-up pack: add the credit. Done BEFORE the "already processed" check on purpose: adding credit is safe to repeat (the unique
 * Checkout session id stops it being added twice), and if it fails here the error makes Stripe send the event again instead of the
 * credit being lost behind a "duplicate" reply.
 */
async function creditTopup(session: Stripe.Checkout.Session): Promise<void> {
  const m = session.metadata ?? {};
  const kind = m.skillsacademy_kind;
  const academy = m.skillsacademy_academy_id ? await Academies.byId(m.skillsacademy_academy_id) : undefined;
  const quantity = parseInt(m.skillsacademy_quantity ?? "", 10);
  const pricePence = parseInt(m.skillsacademy_price_pence ?? "", 10);
  if (session.payment_status === "paid" && academy && isTopupKind(kind) && quantity > 0 && pricePence > 0 && session.amount_total === pricePence) {
    const added = await addTopup({ academyId: academy.id, kind, packId: m.skillsacademy_pack_id || null, quantity, pricePence, stripeSessionId: session.id });
    if (added) await logIntegrationEvent({ kind: "stripe", level: "info", message: `Top-up bought: ${quantity} ${kind === "ai" ? "AI actions" : "avatar minutes"} for ${academy.slug} (£${(pricePence / 100).toFixed(2)}).` });
  } else {
    await logIntegrationEvent({ kind: "stripe", level: "error", message: "A top-up payment arrived but wasn't credited.", detail: `Checkout ${session.id}: status ${session.payment_status}, amount ${session.amount_total}, expected ${pricePence}, academy ${m.skillsacademy_academy_id ?? "?"}, kind ${kind ?? "?"}. Check it in Stripe and add the credit by hand if it was paid.` });
  }
}

export async function POST(req: NextRequest) {
  const stripe = getStripeClient();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    // Not configured yet — Stripe isn't sending anything here in that
    // case anyway (there's no webhook endpoint registered until the
    // platform admin does that as part of setup), but respond clearly
    // rather than 500ing if something does hit this route early.
    return NextResponse.json({ error: "Stripe isn't configured on this deployment." }, { status: 503 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature." }, { status: 400 });

  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch {
    await logIntegrationEvent({
      kind: "stripe",
      level: "error",
      message: "Stripe webhook rejected: signature didn't match STRIPE_WEBHOOK_SECRET.",
      detail: "The signing secret on the Stripe webhook endpoint must be the value of STRIPE_WEBHOOK_SECRET for this site (live and test mode have different secrets).",
    });
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const paid = event.data.object as Stripe.Checkout.Session;
    if (paid.mode === "payment" && paid.metadata?.skillsacademy_topup === "1") {
      await creditTopup(paid);
      return NextResponse.json({ received: true });
    }
  }

  // Idempotency: Stripe retries on anything but a 2xx, and can occasionally
  // deliver the same event more than once anyway. Skip work we've already
  // done rather than e.g. recording the same invoice twice.
  const isNewEvent = await StripeWebhookEvents.markProcessed(event.id, event.type);
  if (!isNewEvent) return NextResponse.json({ received: true, duplicate: true });

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode === "subscription" && session.subscription) {
        const academyId = session.metadata?.skillsacademy_academy_id;
        const planId = session.metadata?.skillsacademy_plan_id;
        const academy = academyId ? await Academies.byId(academyId) : await findAcademyForCustomer(session.customer);
        if (academy) {
          await Academies.setStripeSubscription(academy.id, {
            stripeSubscriptionId: typeof session.subscription === "string" ? session.subscription : session.subscription.id,
            // A subscription started with free trial time left owes nothing yet; it turns active when the first payment is made.
            subscriptionStatus: session.payment_status === "no_payment_required" ? "trialing" : "active",
            planId: planId || undefined,
          });
        }
      }
      break;
    }

    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      const academy = await findAcademyForCustomer(invoice.customer);
      // The GBP 0 invoice that opens a free trial is not a payment: no invoice row, and the academy stays "trialing".
      if (academy && invoice.amount_paid > 0) {
        const alreadyRecorded = invoice.id ? await SubscriptionInvoices.byStripeInvoiceId(invoice.id) : undefined;
        if (!alreadyRecorded) {
          const periodStart = invoice.period_start ? new Date(invoice.period_start * 1000).toISOString() : undefined;
          const periodEnd = invoice.period_end ? new Date(invoice.period_end * 1000).toISOString() : undefined;
          await SubscriptionInvoices.create({
            academy_id: academy.id,
            plan_id: academy.plan_id,
            amount_pence: invoice.amount_paid,
            provider: "stripe",
            stripe_invoice_id: invoice.id,
            period_start: periodStart,
            period_end: periodEnd,
          });
        }
        if (academy.subscription_status !== "active") {
          await Academies.update(academy.id, { subscription_status: "active" });
        }
      }
      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const academy = await findAcademyForCustomer(invoice.customer);
      if (academy) {
        await Academies.update(academy.id, { subscription_status: "past_due" });
      }
      break;
    }

    case "customer.subscription.updated": {
      const subscription = event.data.object as Stripe.Subscription;
      const academy = await findAcademyForCustomer(subscription.customer);
      if (academy) {
        await Academies.setStripeSubscription(academy.id, {
          stripeSubscriptionId: subscription.id,
          subscriptionStatus: mapSubscriptionStatus(subscription.status),
        });
        // The academy asked to cancel, so no renewal may be charged. If this
        // subscription was switched back on some other way (the Stripe
        // Dashboard, an old portal tab), switch renewals off again.
        if (academy.cancellation_requested_at && (subscription.status === "active" || subscription.status === "trialing") && !subscription.cancel_at_period_end) {
          try {
            await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
          } catch (err) {
            await logIntegrationEvent({
              kind: "stripe",
              level: "error",
              message: `Academy "${academy.slug}" asked to cancel but its subscription is set to renew and couldn't be switched off.`,
              detail: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }
      break;
    }

    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      const academy = await findAcademyForCustomer(subscription.customer);
      if (academy) {
        await Academies.update(academy.id, { subscription_status: "canceled" });
      }
      break;
    }

    default:
      // Every other event type is either irrelevant to subscription
      // billing or not yet handled — acknowledging with 200 either way
      // stops Stripe retrying a delivery this app was never going to act
      // on, per Stripe's own recommendation to only subscribe a webhook
      // endpoint to the event types it actually needs.
      break;
  }

  return NextResponse.json({ received: true });
}
