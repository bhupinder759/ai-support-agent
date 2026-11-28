import Stripe from "stripe";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { rules } from "../src/agent/llm.js";
import { buildApp } from "../src/server.js";

const WEBHOOK_SECRET = "whsec_test_secret";
const stripe = new Stripe("sk_test_dummy");

function setup() {
  return buildApp({ dbPath: ":memory:", parser: rules, notify: async () => {}, stripe, webhookSecret: WEBHOOK_SECRET });
}

describe("shop REST API", () => {
  it("requires an Idempotency-Key", async () => {
    const { app } = setup();
    const r = await request(app).post("/api/orders").send({ name: "A", phone: "+15551234567", items: [{ sku: "CAP-NVY", qty: 1 }] });
    expect(r.status).toBe(400);
  });

  it("replays the same order for the same key (no duplicates, stock decremented once)", async () => {
    const { app, shop } = setup();
    const body = { name: "A", phone: "+15551234567", items: [{ sku: "CAP-NVY", qty: 2 }] };
    const a = await request(app).post("/api/orders").set("Idempotency-Key", "k1").send(body);
    const b = await request(app).post("/api/orders").set("Idempotency-Key", "k1").send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.body.id).toBe(a.body.id);
    expect(shop.getProduct("CAP-NVY")!.stock).toBe(23);
  });

  it("refuses to oversell", async () => {
    const { app } = setup();
    const r = await request(app).post("/api/orders").set("Idempotency-Key", "k2")
      .send({ name: "A", phone: "+15551234567", items: [{ sku: "TSHIRT-WHT-L", qty: 5 }] });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("OUT_OF_STOCK");
  });
});

describe("Stripe webhook", () => {
  function signed(event: object) {
    const payload = JSON.stringify(event);
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    return { payload, header };
  }

  it("rejects a bad signature", async () => {
    const { app } = setup();
    const r = await request(app).post("/webhooks/stripe").set("stripe-signature", "t=1,v1=bad")
      .set("Content-Type", "application/json").send(JSON.stringify({ id: "evt_x" }));
    expect(r.status).toBe(400);
  });

  it("marks the order paid once, even if Stripe delivers the event twice", async () => {
    const { app, shop, db } = setup();
    const { order } = shop.createOrder({ idempotencyKey: "w1", name: "A", phone: "+15551234567", items: [{ sku: "CAP-NVY", qty: 1 }] });
    const { payload, header } = signed({ id: "evt_1", object: "event", type: "checkout.session.completed", data: { object: { metadata: { order_id: order.id } } } });

    const first = await request(app).post("/webhooks/stripe").set("stripe-signature", header).set("Content-Type", "application/json").send(payload);
    const second = await request(app).post("/webhooks/stripe").set("stripe-signature", header).set("Content-Type", "application/json").send(payload);
    expect(first.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(shop.getOrder(order.id)!.status).toBe("paid");
    expect((db.prepare("SELECT COUNT(*) n FROM processed_events").get() as { n: number }).n).toBe(1);
  });
});

describe("web chat endpoint", () => {
  it("validates input and answers", async () => {
    const { app } = setup();
    expect((await request(app).post("/chat").send({})).status).toBe(422);
    const r = await request(app).post("/chat").send({ chatId: "x", text: "do you ship worldwide?" });
    expect(r.body.text).toMatch(/worldwide/);
  });
});
