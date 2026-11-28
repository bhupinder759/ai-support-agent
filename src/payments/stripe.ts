import express, { Router } from "express";
import Stripe from "stripe";
import type { Db } from "../db.js";
import type { Order, ShopClient } from "../shop/shop.js";

/**
 * Stripe done right:
 * 1. Verify the signature on the RAW body (JSON-parsed bodies break verification).
 * 2. Record each event id before acting. Stripe delivers at-least-once, so the same event can
 *    arrive twice; the PRIMARY KEY makes the second delivery a no-op instead of a double fulfilment.
 * 3. Always answer 2xx quickly for events we've seen, so Stripe stops retrying.
 */
export function stripeWebhookRoutes(deps: { db: Db; shop: ShopClient; stripe: Stripe; webhookSecret: string }) {
  const r = Router();
  r.post("/stripe", express.raw({ type: "application/json" }), (req, res) => {
    let event: Stripe.Event;
    try {
      event = deps.stripe.webhooks.constructEvent(req.body, req.header("stripe-signature") ?? "", deps.webhookSecret);
    } catch {
      return res.status(400).send("invalid signature");
    }

    const first = deps.db.prepare("INSERT OR IGNORE INTO processed_events (id, type) VALUES (?, ?)").run(event.id, event.type);
    if (first.changes === 0) return res.json({ received: true, duplicate: true });

    switch (event.type) {
      case "checkout.session.completed": {
        const orderId = (event.data.object as Stripe.Checkout.Session).metadata?.order_id;
        if (orderId) deps.shop.markOrder(orderId, "paid");
        break;
      }
      case "checkout.session.expired":
      case "payment_intent.payment_failed": {
        const obj = event.data.object as { metadata?: Record<string, string> };
        if (obj.metadata?.order_id) deps.shop.markOrder(obj.metadata.order_id, "payment_failed");
        break;
      }
    }
    res.json({ received: true });
  });
  return r;
}

/** Creates a Stripe Checkout link for an order. The idempotency key stops duplicate sessions on retries. */
export function stripeCheckout(stripe: Stripe, baseUrl: string) {
  return async (order: Order) => {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: order.items.map((i) => ({
          quantity: i.qty,
          price_data: { currency: "usd", unit_amount: i.price_cents, product_data: { name: i.name } },
        })),
        metadata: { order_id: order.id },
        payment_intent_data: { metadata: { order_id: order.id } },
        success_url: `${baseUrl}/?paid=${order.id}`,
        cancel_url: `${baseUrl}/?cancelled=${order.id}`,
      },
      { idempotencyKey: `checkout:${order.id}` },
    );
    return session.url ?? undefined;
  };
}
