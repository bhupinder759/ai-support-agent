import { readFileSync, existsSync } from "node:fs";

// Tiny .env loader so the project has no extra dependency for it.
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const env = (k: string, d = "") => process.env[k] ?? d;

export const config = {
  port: Number(env("PORT", "3000")),
  llmProvider: env("LLM_PROVIDER", "rules") as "openai" | "ollama" | "rules",
  openaiKey: env("OPENAI_API_KEY"),
  openaiModel: env("OPENAI_MODEL", "gpt-4o-mini"),
  ollamaHost: env("OLLAMA_HOST", "http://127.0.0.1:11434"),
  ollamaModel: env("OLLAMA_MODEL", "llama3.2:3b"),
  telegramToken: env("TELEGRAM_BOT_TOKEN"),
  publicUrl: env("PUBLIC_URL"),
  supportChatId: env("SUPPORT_CHAT_ID"),
  stripeKey: env("STRIPE_SECRET_KEY"),
  stripeWebhookSecret: env("STRIPE_WEBHOOK_SECRET"),
  dbPath: env("DB_PATH", "data/app.db"),
};
