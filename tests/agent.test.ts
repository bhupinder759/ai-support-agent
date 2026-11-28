import { describe, expect, it, vi } from "vitest";
import { rules } from "../src/agent/llm.js";
import type { Handoff } from "../src/agent/notify.js";
import { buildApp } from "../src/server.js";

function setup() {
  const notify = vi.fn(async (_h: Handoff) => {});
  const { agent, shop, db } = buildApp({ dbPath: ":memory:", parser: rules, notify });
  return { agent, shop, db, notify };
}

describe("FAQ answers come from the knowledge base", () => {
  it("answers shipping questions", async () => {
    const { agent } = setup();
    expect((await agent.handle("c1", "How long does delivery take?")).text).toMatch(/3–5 business days/);
  });
  it("answers returns", async () => {
    const { agent } = setup();
    expect((await agent.handle("c1", "can I get a refund?")).text).toMatch(/30 days/);
  });
});

describe("products come from live data", () => {
  it("shows real price and stock", async () => {
    const { agent } = setup();
    const r = await agent.handle("c1", "how much is the hoodie, is it in stock?");
    expect(r.text).toContain("$49.00");
    expect(r.text).toContain("12 in stock");
  });
  it("never sells out-of-stock items", async () => {
    const { agent } = setup();
    expect((await agent.handle("c1", "I want to buy the logo mug")).text).toMatch(/out of stock/);
  });
});

describe("order flow", () => {
  async function order(agent: ReturnType<typeof setup>["agent"], chat: string) {
    await agent.handle(chat, "I want 2 black t-shirt");
    await agent.handle(chat, "Alex Smith");
    return agent.handle(chat, "+1 555 123 4567");
  }

  it("reads line items back before placing the order", async () => {
    const { agent } = setup();
    const confirm = await order(agent, "c2");
    expect(confirm.text).toContain("2 × Black T-shirt (M): $38.00");
    expect(confirm.text).toContain("Total: $38.00");
  });

  it("places exactly one order with accurate line items and decrements stock", async () => {
    const { agent, shop } = setup();
    await order(agent, "c3");
    const placed = await agent.handle("c3", "yes");
    expect(placed.orderId).toBeDefined();
    const o = shop.getOrder(placed.orderId!)!;
    expect(o.items).toEqual([{ sku: "TSHIRT-BLK-M", qty: 2, name: "Black T-shirt (M)", price_cents: 1900 }]);
    expect(o.total_cents).toBe(3800);
    expect(shop.getProduct("TSHIRT-BLK-M")!.stock).toBe(38);

    const again = await agent.handle("c3", "yes"); // double tap / re-delivered update
    expect(again.orderId).toBeUndefined();
    expect(shop.getProduct("TSHIRT-BLK-M")!.stock).toBe(38);
  });

  it("cancel creates nothing", async () => {
    const { agent, db } = setup();
    await order(agent, "c4");
    await agent.handle("c4", "cancel");
    expect((db.prepare("SELECT COUNT(*) n FROM orders").get() as { n: number }).n).toBe(0);
  });

  it("tracks an order by id", async () => {
    const { agent } = setup();
    await order(agent, "c5");
    const { orderId } = await agent.handle("c5", "yes");
    expect((await agent.handle("c5", `where is my order ${orderId}?`)).text).toContain("pending payment");
  });
});

describe("human handover", () => {
  it("collects details and alerts the team in under 5 seconds", async () => {
    const { agent, notify, db } = setup();
    await agent.handle("c6", "I want to talk to a person");
    await agent.handle("c6", "Maria");
    await agent.handle("c6", "+44 20 7946 0958");
    await agent.handle("c6", "My parcel arrived damaged");
    const t0 = performance.now();
    const r = await agent.handle("c6", "tomorrow after 3pm");
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(r.handoff).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0][0]).toMatchObject({ name: "Maria", phone: "+44 20 7946 0958", issue: "My parcel arrived damaged" });
    expect((db.prepare("SELECT COUNT(*) n FROM handoffs").get() as { n: number }).n).toBe(1);
  });

  it("offers a human after repeated misunderstandings", async () => {
    const { agent } = setup();
    await agent.handle("c7", "qwerty zxcv");
    expect((await agent.handle("c7", "asdf hjkl")).text).toMatch(/get a person/);
  });
});
