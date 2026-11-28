import { randomUUID } from "node:crypto";
import type { Db } from "../db.js";

/**
 * Stands in for the client's "existing online system". In a real project this is their REST API;
 * the agent only talks to it through the ShopClient interface below, so swapping it is one class.
 */
export interface Product { sku: string; name: string; description: string; price_cents: number; stock: number }
export interface OrderItem { sku: string; qty: number }
export interface Order {
  id: string; customer_name: string; customer_phone: string; items: (OrderItem & { name: string; price_cents: number })[];
  total_cents: number; status: string; created_at: string;
}

export interface ShopClient {
  searchProducts(query: string): Product[];
  getProduct(sku: string): Product | undefined;
  getOrder(id: string): Order | undefined;
  createOrder(input: { idempotencyKey: string; name: string; phone: string; items: OrderItem[] }): { order: Order; replayed: boolean };
  markOrder(id: string, status: string): void;
}

export class OrderError extends Error {
  constructor(message: string, public code: "OUT_OF_STOCK" | "UNKNOWN_SKU" | "BAD_QTY") { super(message); }
}

const SEED: Product[] = [
  { sku: "TSHIRT-BLK-M", name: "Black T-shirt (M)", description: "100% cotton, regular fit", price_cents: 1900, stock: 40 },
  { sku: "TSHIRT-WHT-L", name: "White T-shirt (L)", description: "100% cotton, regular fit", price_cents: 1900, stock: 3 },
  { sku: "HOODIE-GRY-M", name: "Grey Hoodie (M)", description: "Fleece-lined, kangaroo pocket", price_cents: 4900, stock: 12 },
  { sku: "MUG-LOGO", name: "Logo Mug", description: "350 ml ceramic, dishwasher safe", price_cents: 1200, stock: 0 },
  { sku: "CAP-NVY", name: "Navy Cap", description: "Adjustable strap, embroidered logo", price_cents: 2200, stock: 25 },
];

export function seedShop(db: Db) {
  const ins = db.prepare("INSERT OR IGNORE INTO products (sku,name,description,price_cents,stock) VALUES (?,?,?,?,?)");
  for (const p of SEED) ins.run(p.sku, p.name, p.description, p.price_cents, p.stock);
}

export class LocalShop implements ShopClient {
  constructor(private db: Db) {}

  searchProducts(query: string): Product[] {
    const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
    const all = this.db.prepare("SELECT * FROM products").all() as unknown as Product[];
    return all
      .map((p) => ({ p, hits: words.filter((w) => `${p.name} ${p.description} ${p.sku}`.toLowerCase().includes(w)).length }))
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .map((x) => x.p);
  }

  getProduct(sku: string) {
    return this.db.prepare("SELECT * FROM products WHERE sku = ?").get(sku.toUpperCase()) as Product | undefined;
  }

  getOrder(id: string): Order | undefined {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as any;
    return row ? { ...row, items: JSON.parse(row.items) } : undefined;
  }

  /**
   * Idempotent order creation. The same idempotency key always returns the same order, even if the
   * customer double-taps "yes", Telegram re-delivers the update, or the network retries the request.
   * Stock check + decrement + insert happen in one transaction so stock can't go negative.
   */
  createOrder({ idempotencyKey, name, phone, items }: { idempotencyKey: string; name: string; phone: string; items: OrderItem[] }) {
    const existing = this.db.prepare("SELECT id FROM orders WHERE idempotency_key = ?").get(idempotencyKey) as { id: string } | undefined;
    if (existing) return { order: this.getOrder(existing.id)!, replayed: true };

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const again = this.db.prepare("SELECT id FROM orders WHERE idempotency_key = ?").get(idempotencyKey) as { id: string } | undefined;
      if (again) { this.db.exec("COMMIT"); return { order: this.getOrder(again.id)!, replayed: true }; }

      const lines = items.map((it) => {
        if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 20) throw new OrderError(`Invalid quantity for ${it.sku}`, "BAD_QTY");
        const p = this.getProduct(it.sku);
        if (!p) throw new OrderError(`Unknown product ${it.sku}`, "UNKNOWN_SKU");
        if (p.stock < it.qty) throw new OrderError(`Only ${p.stock} left of ${p.name}`, "OUT_OF_STOCK");
        return { sku: p.sku, qty: it.qty, name: p.name, price_cents: p.price_cents };
      });
      for (const l of lines) this.db.prepare("UPDATE products SET stock = stock - ? WHERE sku = ?").run(l.qty, l.sku);
      const id = `ord_${randomUUID().slice(0, 8)}`;
      const total = lines.reduce((s, l) => s + l.qty * l.price_cents, 0);
      this.db.prepare("INSERT INTO orders (id,idempotency_key,customer_name,customer_phone,items,total_cents) VALUES (?,?,?,?,?,?)")
        .run(id, idempotencyKey, name, phone, JSON.stringify(lines), total);
      this.db.exec("COMMIT");
      return { order: this.getOrder(id)!, replayed: false };
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  markOrder(id: string, status: string) {
    this.db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, id);
  }
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
