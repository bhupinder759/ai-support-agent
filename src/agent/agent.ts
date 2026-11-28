import type { Db } from "../db.js";
import { money, OrderError, type OrderItem, type ShopClient, type Order } from "../shop/shop.js";
import { searchFaq } from "./faq.js";
import type { IntentParser } from "./llm.js";
import type { Notifier } from "./notify.js";

type Stage = "idle" | "order_name" | "order_phone" | "order_confirm" | "handoff";
interface Session {
  stage: Stage;
  cart: OrderItem[];
  name?: string;
  phone?: string;
  cartVersion: number; // part of the idempotency key: same cart + same chat = same order
  handoff: { name?: string; phone?: string; issue?: string; preferredTime?: string };
  transcript: string[];
  misses: number;
}

export interface AgentDeps {
  db: Db;
  shop: ShopClient;
  parser: IntentParser;
  notify: Notifier;
  checkoutUrl?: (order: Order) => Promise<string | undefined>;
}

export interface AgentReply { text: string; handoff?: boolean; orderId?: string }

const HELP = "Hi! I'm the shop assistant 👋 I can:\n• answer questions (shipping, returns, sizes, payment)\n• check price and stock\n• place an order for you\n• track an order (send your order ID)\n• connect you with a person";
const PHONE = /^\+?[\d\s\-()]{7,20}$/;

export class SupportAgent {
  constructor(private d: AgentDeps) {}

  private load(chatId: string): Session {
    const row = this.d.db.prepare("SELECT state FROM sessions WHERE chat_id = ?").get(chatId) as { state: string } | undefined;
    return row ? JSON.parse(row.state) : { stage: "idle", cart: [], cartVersion: 1, handoff: {}, transcript: [], misses: 0 };
  }

  private save(chatId: string, s: Session) {
    s.transcript = s.transcript.slice(-30);
    this.d.db.prepare("INSERT INTO sessions (chat_id, state) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET state = excluded.state")
      .run(chatId, JSON.stringify(s));
  }

  async handle(chatId: string, text: string): Promise<AgentReply> {
    const s = this.load(chatId);
    s.transcript.push(`customer: ${text}`);
    const reply = await this.step(chatId, s, text.trim());
    s.transcript.push(`bot: ${reply.text}`);
    this.save(chatId, s);
    return reply;
  }

  private async step(chatId: string, s: Session, text: string): Promise<AgentReply> {
    // Mid-conversation steps don't need the LLM: we know exactly what we asked for.
    if (s.stage === "handoff") return this.continueHandoff(chatId, s, text);
    if (s.stage === "order_name") {
      s.name = text.slice(0, 100);
      s.stage = "order_phone";
      return { text: `Thanks, ${s.name}. What's the best phone number to reach you?` };
    }
    if (s.stage === "order_phone") {
      if (!PHONE.test(text)) return { text: "That doesn't look like a phone number. Please send it like +1 555 123 4567." };
      s.phone = text;
      s.stage = "order_confirm";
      return { text: this.summary(s) };
    }

    const skus = (this.d.db.prepare("SELECT sku FROM products").all() as { sku: string }[]).map((r) => r.sku);
    const intent = await this.d.parser.parse(text, skus);

    if (s.stage === "order_confirm") {
      if (intent.intent === "confirm") return this.placeOrder(chatId, s);
      if (intent.intent === "cancel") { this.resetOrder(s); return { text: "No problem, I've cancelled that. Anything else?" }; }
      return { text: `Please reply "yes" to place the order or "cancel" to stop.\n\n${this.summary(s)}` };
    }

    switch (intent.intent) {
      case "greeting":
        return { text: HELP };
      case "human":
        s.stage = "handoff";
        s.handoff = {};
        return { text: "Sure, I'll connect you with our team. First, what's your name?" };
      case "order_status": {
        if (!intent.orderId) return { text: "Please send your order ID (it looks like ord_1a2b3c4d)." };
        const o = this.d.shop.getOrder(intent.orderId.toLowerCase());
        return o
          ? { text: `Order ${o.id}: ${o.status.replace(/_/g, " ")}. ${o.items.map((i) => `${i.qty} × ${i.name}`).join(", ")} · total ${money(o.total_cents)}.` }
          : { text: `I couldn't find order ${intent.orderId}. Please double-check the ID.` };
      }
      case "order":
        return this.addToCart(s, intent.sku, intent.qty ?? 1, intent.query ?? text);
      case "product":
        return this.productInfo(s, intent.sku, intent.query ?? text);
      default: {
        const hit = searchFaq(intent.query ?? text);
        if (hit) { s.misses = 0; return { text: hit.entry.a }; }
        const products = this.d.shop.searchProducts(text);
        if (products.length) return this.productInfo(s, products[0].sku, text);
        s.misses += 1;
        if (s.misses >= 2) {
          s.stage = "handoff";
          s.handoff = {};
          return { text: "I'm not sure I can answer that one, so let me get a person to help. What's your name?" };
        }
        return { text: "Sorry, I didn't get that. I can help with orders, prices, shipping, returns and sizes, or connect you with a person." };
      }
    }
  }

  private productInfo(s: Session, sku: string | undefined, query: string): AgentReply {
    const items = sku ? [this.d.shop.getProduct(sku)].filter(Boolean) : this.d.shop.searchProducts(query);
    if (!items.length) { s.misses += 1; return { text: "I couldn't find that product. We have T-shirts, hoodies, mugs and caps." }; }
    s.misses = 0;
    return { text: items.slice(0, 4).map((p) => `${p!.name} (${p!.sku}): ${money(p!.price_cents)} · ${p!.stock > 0 ? `${p!.stock} in stock` : "out of stock"}`).join("\n") };
  }

  private addToCart(s: Session, sku: string | undefined, qty: number, query: string): AgentReply {
    const p = sku ? this.d.shop.getProduct(sku) : this.d.shop.searchProducts(query)[0];
    if (!p) return { text: "Which product would you like? We have T-shirts, hoodies, mugs and caps." };
    if (p.stock < qty) return { text: p.stock === 0 ? `Sorry, ${p.name} is out of stock right now.` : `Only ${p.stock} of ${p.name} left. How many would you like?` };
    s.cart.push({ sku: p.sku, qty });
    s.cartVersion += 1;
    s.misses = 0;
    if (s.name && s.phone) { s.stage = "order_confirm"; return { text: this.summary(s) }; }
    s.stage = "order_name";
    return { text: `Added ${qty} × ${p.name} (${money(p.price_cents)} each). What name should I put the order under?` };
  }

  /** Read the line items back before anything is created: no surprise orders. */
  private summary(s: Session): string {
    const lines = s.cart.map((i) => {
      const p = this.d.shop.getProduct(i.sku)!;
      return `• ${i.qty} × ${p.name}: ${money(p.price_cents * i.qty)}`;
    });
    const total = s.cart.reduce((sum, i) => sum + this.d.shop.getProduct(i.sku)!.price_cents * i.qty, 0);
    return `Please confirm your order:\n${lines.join("\n")}\nTotal: ${money(total)}\nName: ${s.name} · Phone: ${s.phone}\n\nReply "yes" to place it or "cancel".`;
  }

  private async placeOrder(chatId: string, s: Session): Promise<AgentReply> {
    try {
      const { order } = this.d.shop.createOrder({
        // Duplicate deliveries of the same "yes" (Telegram retries, double taps, two workers) share this key.
        idempotencyKey: `chat:${chatId}:cart:${s.cartVersion}`,
        name: s.name!, phone: s.phone!, items: s.cart,
      });
      const url = this.d.checkoutUrl ? await this.d.checkoutUrl(order) : undefined;
      this.resetOrder(s, true);
      return {
        orderId: order.id,
        text: `✅ Order placed! ID: ${order.id} · total ${money(order.total_cents)}.` + (url ? `\nPay securely here: ${url}` : "\nWe'll send a payment link shortly."),
      };
    } catch (e) {
      if (e instanceof OrderError) { this.resetOrder(s); return { text: `I couldn't place that order: ${e.message}. Want to try something else?` }; }
      throw e;
    }
  }

  private resetOrder(s: Session, keepContact = false) {
    s.stage = "idle";
    s.cart = [];
    s.cartVersion += 1;
    if (!keepContact) { s.name = undefined; s.phone = undefined; }
  }

  private async continueHandoff(chatId: string, s: Session, text: string): Promise<AgentReply> {
    const h = s.handoff;
    if (!h.name) { h.name = text.slice(0, 100); return { text: "Thanks. What phone number should our team call?" }; }
    if (!h.phone) {
      if (!PHONE.test(text)) return { text: "Please send a valid phone number, like +1 555 123 4567." };
      h.phone = text;
      return { text: "Got it. In one or two sentences, what do you need help with?" };
    }
    if (!h.issue) { h.issue = text.slice(0, 500); return { text: "And when is a good time to call you?" }; }
    h.preferredTime = text.slice(0, 100);
    const payload = { chatId, name: h.name, phone: h.phone, issue: h.issue, preferredTime: h.preferredTime, transcript: s.transcript };
    this.d.db.prepare("INSERT INTO handoffs (chat_id,name,phone,issue,preferred_time,transcript) VALUES (?,?,?,?,?,?)")
      .run(chatId, h.name, h.phone, h.issue, h.preferredTime, JSON.stringify(s.transcript));
    await this.d.notify(payload);
    s.stage = "idle";
    s.handoff = {};
    s.misses = 0;
    return { handoff: true, text: `Thanks ${payload.name}! I've passed this to our team and they'll call you at ${payload.phone} (${payload.preferredTime}).` };
  }
}
