import type { Express } from "express";
import { Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import type { SupportAgent } from "../agent/agent.js";

/**
 * Telegram channel. Production uses a webhook (HTTPS + secret token header, as Telegram recommends);
 * local dev falls back to long polling. The bot token only ever lives in the environment.
 */
export async function startTelegram(app: Express, agent: SupportAgent, opts: { token: string; publicUrl?: string }) {
  const bot = new Telegraf(opts.token);
  const seen = new Set<number>(); // Telegram may re-deliver an update; answer it once

  bot.on(message("text"), async (ctx) => {
    if (seen.has(ctx.update.update_id)) return;
    seen.add(ctx.update.update_id);
    if (seen.size > 5000) seen.clear();
    await ctx.sendChatAction("typing");
    const reply = await agent.handle(`tg:${ctx.chat.id}`, ctx.message.text);
    await ctx.reply(reply.text);
  });

  if (opts.publicUrl) {
    const secret = opts.token.split(":")[1]?.slice(0, 32).replace(/[^A-Za-z0-9_-]/g, "") || "secret";
    app.use(await bot.createWebhook({ domain: opts.publicUrl, path: "/telegram/webhook", secret_token: secret }));
    console.log(`[telegram] webhook at ${opts.publicUrl}/telegram/webhook`);
  } else {
    bot.launch().catch((e) => console.error("[telegram] polling failed", e));
    console.log("[telegram] long polling (dev mode)");
  }
  return bot;
}
