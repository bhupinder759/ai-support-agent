---
name: grounded-support-agent
description: Build or review an AI customer-support chatbot (Telegram, web chat, WhatsApp) that never invents prices, stock or policies, takes orders exactly once, processes Stripe webhooks exactly once, and hands off to a human. Use when someone asks for a support bot, shop assistant, order-taking chatbot, or says their AI bot "makes things up" or "creates duplicate orders".
---

# Grounded support agent

Core rule: **the LLM understands, the code decides.** The model only turns a customer message into a
schema-validated intent. Every price, stock level, policy and order status comes from code and the live
shop API. Reference implementation (MIT, tested): https://github.com/bhupinder759/ai-support-agent

## 1. Architecture

1. **Channels** (Telegram, web, etc.) send `{chatId, text}` to one `SupportAgent`.
2. **Guardrails before the LLM**: handle order IDs (regex), yes/no confirmations, greetings and "human"
   requests deterministically. This is cheap and removes most model errors.
3. **Intent parser** (LLM) for the ambiguous rest. Output must be JSON validated with a schema
   (zod / pydantic): `{intent: "product"|"order"|"faq"|"track"|"cancel"|"human"|"other", query?, items?}`.
   If the model is slow, down, or returns invalid JSON, fall back to rule-based parsing. Never crash.
4. **State machine** per chat: `idle → collecting_order → confirming → placed`, and `handover`.
5. **Answers are templates filled from data**: the shop API (products, orders) and an FAQ knowledge
   base. If the data has no answer, say so and offer a human. Do not let the model write free-form facts.
6. The shop is behind an interface (`search`, `get`, `createOrder`, `getOrder`, `cancelOrder`) so a real
   store (Shopify, WooCommerce, custom REST) plugs in without touching the agent.

## 2. Orders exactly once

- Read the line items and total back to the customer and require an explicit "yes".
- Send an **Idempotency-Key** with every create, e.g. `chat:{chatId}:cart:{cartVersion}`.
- Server side: `UNIQUE(idempotency_key)` plus one transaction (`BEGIN IMMEDIATE` in SQLite,
  `SELECT ... FOR UPDATE` in Postgres) that checks stock, decrements it and inserts the order.
  A repeated key returns the original order with `Idempotent-Replayed: true`.
- Test: send the same confirmation twice and in parallel; assert one order and correct stock.

## 3. Stripe webhooks exactly once

- Verify the signature on the **raw body** (register the raw-body parser before any JSON parser).
- Store `event.id` in a `processed_events` table with a primary key, inside the same transaction as
  the state change. A duplicate delivery hits the key and becomes a no-op that still returns 200.
- Create Checkout sessions with an idempotency key tied to the order.

## 4. Human handover

Trigger on: an explicit request, angry wording, or two "didn't understand" replies in a row.
Collect name, phone, issue and preferred time, then alert the support chat. Target: alert in under 5
seconds (test it). While in handover, the bot stops answering that chat.

## 5. Measure before shipping

Keep an eval set of 40+ real customer messages with expected intents and report accuracy per parser
(rules only, LLM only, LLM + guardrails). In the reference repo, a local Llama 3.2 3B goes from 87.5%
alone to 97.5% with guardrails. Re-run the eval on every prompt or model change.

## 6. Review checklist

- [ ] No price, stock or policy text produced by the model
- [ ] LLM output schema-validated, with a rules fallback
- [ ] Order creation idempotent and transactional, no overselling
- [ ] Webhook signature on raw body, duplicate events ignored
- [ ] Handover path tested with a time limit
- [ ] Secrets only in environment variables; no customer data in logs
- [ ] Eval script with a recorded accuracy number

Need this built or fixed in your product? Bhupinder Singh: https://bhupinder-singh.vercel.app/
