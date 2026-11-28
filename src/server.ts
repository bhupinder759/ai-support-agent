import express from "express";
import Stripe from "stripe";
import { z } from "zod";
import { SupportAgent } from "./agent/agent.js";
import { intentParser, type IntentParser } from "./agent/llm.js";
import { telegramNotifier, type Notifier } from "./agent/notify.js";
import { config } from "./config.js";
import { openDb, type Db } from "./db.js";
import { stripeCheckout, stripeWebhookRoutes } from "./payments/stripe.js";
import { shopRoutes } from "./shop/routes.js";
import { LocalShop, seedShop } from "./shop/shop.js";

export interface BuildOptions { dbPath?: string; parser?: IntentParser; notify?: Notifier; stripe?: Stripe; webhookSecret?: string }

export function buildApp(opts: BuildOptions = {}) {
  const db: Db = openDb(opts.dbPath ?? config.dbPath);
  seedShop(db);
  const shop = new LocalShop(db);
  const stripe = opts.stripe ?? (config.stripeKey ? new Stripe(config.stripeKey) : undefined);
  const agent = new SupportAgent({
    db, shop,
    parser: opts.parser ?? intentParser(),
    notify: opts.notify ?? telegramNotifier,
    checkoutUrl: stripe && config.stripeKey ? stripeCheckout(stripe, config.publicUrl || `http://localhost:${config.port}`) : undefined,
  });

  const app = express();
  app.disable("x-powered-by");

  // Stripe needs the raw body, so mount it BEFORE express.json().
  const secret = opts.webhookSecret ?? config.stripeWebhookSecret;
  if (stripe && secret) app.use("/webhooks", stripeWebhookRoutes({ db, shop, stripe, webhookSecret: secret }));

  app.use(express.json({ limit: "100kb" }));
  app.use(express.static("public"));
  app.use("/api", shopRoutes(shop));

  const ChatBody = z.object({ chatId: z.string().min(1).max(100), text: z.string().min(1).max(2000) });
  app.post("/chat", async (req, res) => {
    const body = ChatBody.safeParse(req.body);
    if (!body.success) return res.status(422).json({ error: "chatId and text are required" });
    res.json(await agent.handle(`web:${body.data.chatId}`, body.data.text));
  });

  app.get("/health", (_req, res) => res.json({ ok: true, llm: (opts.parser ?? intentParser()).name }));

  return { app, db, shop, agent };
}
