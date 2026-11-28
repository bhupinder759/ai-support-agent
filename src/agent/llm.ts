import { z } from "zod";
import { config } from "../config.js";

/**
 * The LLM's only job is UNDERSTANDING: turn a free-text message into a structured intent.
 * Facts (prices, stock, policies) and actions (orders, handover) come from code + the live API,
 * so the bot cannot invent a price or a refund policy. Output is schema-validated; if the model
 * returns junk or is unreachable we fall back to deterministic rules, so the bot never goes down.
 */
export const IntentSchema = z.object({
  intent: z.enum(["greeting", "faq", "product", "order", "order_status", "human", "confirm", "cancel", "other"]),
  query: z.string().optional(),
  sku: z.string().optional(),
  qty: z.number().int().positive().optional(),
  orderId: z.string().optional(),
});
export type Intent = z.infer<typeof IntentSchema>;

export interface IntentParser { name: string; parse(text: string, skus: string[]): Promise<Intent> }

const ORDER_ID = /\bord_[a-z0-9]{8}\b/i;

export const rules: IntentParser = {
  name: "rules",
  async parse(text, skus) {
    const t = text.toLowerCase().trim();
    const orderId = text.match(ORDER_ID)?.[0];
    const qty = Number(t.match(/\b(\d{1,2})\s*(x|pcs|pieces|units)?\b/)?.[1]) || undefined;
    const sku = skus.find((s) => t.includes(s.toLowerCase()));
    if (/^(hi|hello|hey|start|\/start|yo|good (morning|evening))\b/.test(t)) return { intent: "greeting" };
    if (/^(yes|yep|yeah|confirm|correct|ok|okay|sure|go ahead|place it)\b/.test(t)) return { intent: "confirm" };
    if (/^(no|nope|cancel|stop|never ?mind)\b/.test(t)) return { intent: "cancel" };
    if (/\b(human|agent|person|someone|call me|talk to|speak to|complain|complaint|manager|angry|lawyer)\b/.test(t)) return { intent: "human" };
    if (orderId || /\b(status|where is my|track|tracking)\b/.test(t)) return { intent: "order_status", orderId };
    if (/\b(buy|order|purchase|want|get me|i'?ll take|add)\b/.test(t)) return { intent: "order", query: text, sku, qty };
    if (/\b(price|cost|how much|in stock|available|do you have|sell)\b/.test(t)) return { intent: "product", query: text, sku };
    return { intent: "faq", query: text };
  },
};

const SYSTEM = (skus: string[]) => `You classify customer-support messages for an online shop.
Return ONLY JSON: {"intent": one of greeting|faq|product|order|order_status|human|confirm|cancel|other,
"query"?: string, "sku"?: one of ${JSON.stringify(skus)}, "qty"?: integer, "orderId"?: string like "ord_xxxxxxxx"}.
- order = they want to buy something. product = asking price/stock/availability. faq = shipping, returns, sizes, payment, care, hours.
- human = asks for a person OR is upset/complaining. confirm/cancel = replying yes/no to a confirmation.
Never answer the question yourself.`;

async function askJson(url: string, body: unknown, headers: Record<string, string>, pick: (j: any) => string) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
  return JSON.parse(pick(await res.json()));
}

function withFallback(name: string, call: (text: string, skus: string[]) => Promise<unknown>): IntentParser {
  return {
    name,
    async parse(text, skus) {
      // Guardrails first: unambiguous patterns (order IDs, yes/no, greetings) never go to the model.
      const sure = await rules.parse(text, skus);
      if (["greeting", "confirm", "cancel", "order_status"].includes(sure.intent)) return sure;
      try {
        const parsed = IntentSchema.safeParse(await call(text, skus));
        if (parsed.success) return parsed.data;
      } catch (e) {
        console.warn(`[llm:${name}] falling back to rules:`, (e as Error).message);
      }
      return rules.parse(text, skus);
    },
  };
}

export const openai = withFallback("openai", (text, skus) =>
  askJson("https://api.openai.com/v1/chat/completions",
    { model: config.openaiModel, temperature: 0, response_format: { type: "json_object" },
      messages: [{ role: "system", content: SYSTEM(skus) }, { role: "user", content: text }] },
    { Authorization: `Bearer ${config.openaiKey}` }, (j) => j.choices[0].message.content));

export const ollama = withFallback("ollama", (text, skus) =>
  askJson(`${config.ollamaHost}/api/chat`,
    { model: config.ollamaModel, stream: false, format: "json", options: { temperature: 0 },
      messages: [{ role: "system", content: SYSTEM(skus) }, { role: "user", content: text }] },
    {}, (j) => j.message.content));

export function intentParser(): IntentParser {
  if (config.llmProvider === "openai" && config.openaiKey) return openai;
  if (config.llmProvider === "ollama") return ollama;
  return rules;
}
