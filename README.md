# AI Support Agent: Telegram + web chat for online shops

[![CI](https://github.com/bhupinder759/ai-support-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/bhupinder759/ai-support-agent/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D22.5-339933) ![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6) ![License](https://img.shields.io/badge/license-MIT-blue)

A production-style customer-support agent that:

- **answers questions from your live data** (products, prices, stock, order status) and a policy knowledge base, so it **never invents a price or a refund policy**
- **takes orders safely**: reads the line items back to the customer, and uses **idempotency keys + a DB transaction**, so a double-tap or a re-delivered message can never create two orders or oversell stock
- **hands off to a human** when asked, when the customer is upset, or when it doesn't understand twice: collects name, phone, issue and preferred time, then alerts your support chat in **under 5 seconds**
- **processes Stripe payments correctly**: signature-verified webhooks on the raw body, **exactly-once handling** of at-least-once deliveries, and idempotent Checkout sessions
- runs on **Telegram** (webhook in production, polling in dev) and a **web chat** widget
- works with **OpenAI**, a **local LLM via Ollama** (no data leaves your server), or **no AI key at all** (deterministic rules)

![web chat](docs/web-chat.jpg)

## Design: the LLM understands, the code decides

```mermaid
flowchart LR
  C[Customer<br/>Telegram / Web] --> A[SupportAgent<br/>state machine]
  A -->|"free text"| G{Guardrails<br/>order IDs, yes/no}
  G -->|ambiguous| L[LLM intent parser<br/>OpenAI / Ollama<br/>zod-validated JSON]
  G -->|certain| A
  L --> A
  A -->|facts| S[(Shop API<br/>products · orders)]
  A -->|policies| K[FAQ knowledge base]
  A -->|"order (Idempotency-Key)"| S
  A -->|handover| H[Support chat alert &lt;5s]
  ST[Stripe] -->|signed webhook| W[Webhook handler<br/>processed_events PK] --> S
```

Most "AI chatbots" let the model write the answer and hope it's right. Here the model only turns a
message into a **schema-validated intent** (`order`, `product`, `faq`, `human`, …). Every price, stock
level, policy and order comes from code and the live API. If the model is slow, down or returns junk,
the bot falls back to deterministic rules and keeps working.

## Measured, not guessed

`npm run eval` runs 40 realistic customer messages through the intent parser:

| Parser | Intent accuracy |
|---|---|
| Local Llama 3.2 3B (Ollama) + guardrails | **97.5 %** (39/40) |
| Local Llama 3.2 3B alone | 87.5 % (35/40) |
| Rules only (no LLM) | 100 % on this set. ⚠️ The rules were written alongside these cases, so treat this as a lower bound on what an LLM adds for unseen phrasing |

The guardrails (order IDs, yes/no, greetings handled before the model) are what take a small, free,
local model from 87.5 % to 97.5 %.

## Tests

```bash
npm test        # 16 tests: FAQ grounding, live prices/stock, read-back, exactly-once orders,
                # no overselling, cancel, tracking, human handover < 5 s, Stripe signature + duplicate events
npm run typecheck
```

## Run it

```bash
npm install
cp .env.example .env      # works as-is with LLM_PROVIDER=rules
npm run dev               # http://localhost:3000 for the web chat
```

- **Telegram:** set `TELEGRAM_BOT_TOKEN` (from @BotFather). Locally it long-polls; in production set
  `PUBLIC_URL=https://your-domain` and it registers a webhook with a secret token header.
- **Handover alerts:** set `SUPPORT_CHAT_ID` to your team's Telegram chat.
- **Local AI:** `ollama pull llama3.2:3b`, then `LLM_PROVIDER=ollama`.
- **Stripe (test mode):** set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, then
  `stripe listen --forward-to localhost:3000/webhooks/stripe`.
- **Docker:** `docker compose up -d` (add `--profile local-llm` for Ollama). The Dockerfile is
  provided but hasn't been built in CI yet.

## Plugging in a real shop

The agent talks to the shop only through the `ShopClient` interface (`src/shop/shop.ts`).
`LocalShop` is a demo store on SQLite; to connect a real system (Shopify, WooCommerce, a custom REST
API) implement those five methods against it. Nothing else changes.

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/chat` | `{chatId, text}` → `{text, orderId?, handoff?}` |
| GET | `/api/products?q=` | search products |
| POST | `/api/orders` | **requires `Idempotency-Key`**; same key returns the same order (`Idempotent-Replayed: true`) |
| GET | `/api/orders/:id` | order status |
| POST | `/webhooks/stripe` | raw body, signature verified, duplicate events ignored |
| GET | `/health` | liveness + active LLM provider |

## Stack

Node.js 24 · TypeScript (strict) · Express · Telegraf · Stripe · zod · SQLite (built-in `node:sqlite`) · Vitest · Docker · GitHub Actions

---

Built by **Bhupinder Singh**: backend engineer (Node.js/NestJS), payments at a 100K+ download super app,
merged PRs in Medusa and Sidequest. Need an AI agent or a production bug fixed? Contact me through
[my portfolio](https://bhupinder-singh.vercel.app/) or [GitHub](https://github.com/bhupinder759).
