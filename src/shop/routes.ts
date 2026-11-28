import { Router } from "express";
import { z } from "zod";
import { OrderError, type ShopClient } from "./shop.js";

/** REST API of the demo shop: what a client's "existing online system" usually looks like. */
export function shopRoutes(shop: ShopClient) {
  const r = Router();

  r.get("/products", (req, res) => {
    const q = String(req.query.q ?? "");
    res.json(q ? shop.searchProducts(q) : shop.searchProducts("shirt hoodie mug cap"));
  });

  r.get("/products/:sku", (req, res) => {
    const p = shop.getProduct(req.params.sku);
    p ? res.json(p) : res.status(404).json({ error: "not_found" });
  });

  r.get("/orders/:id", (req, res) => {
    const o = shop.getOrder(req.params.id);
    o ? res.json(o) : res.status(404).json({ error: "not_found" });
  });

  const OrderBody = z.object({
    name: z.string().min(1).max(100),
    phone: z.string().min(5).max(30),
    items: z.array(z.object({ sku: z.string(), qty: z.number().int().min(1).max(20) })).min(1).max(20),
  });

  r.post("/orders", (req, res) => {
    const key = req.header("Idempotency-Key");
    if (!key) return res.status(400).json({ error: "Idempotency-Key header is required" });
    const body = OrderBody.safeParse(req.body);
    if (!body.success) return res.status(422).json({ error: "invalid_body", details: body.error.issues });
    try {
      const { order, replayed } = shop.createOrder({ idempotencyKey: key, ...body.data });
      res.status(replayed ? 200 : 201).setHeader("Idempotent-Replayed", String(replayed)).json(order);
    } catch (e) {
      if (e instanceof OrderError) return res.status(409).json({ error: e.code, message: e.message });
      throw e;
    }
  });

  return r;
}
