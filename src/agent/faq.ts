/**
 * Knowledge base the agent is allowed to answer from. Answers are grounded: the agent quotes these
 * (or live API data) and never invents policies. Retrieval is a small keyword scorer; swap in
 * embeddings for large catalogues without touching the agent.
 */
export interface FaqEntry { id: string; q: string[]; a: string }

export const FAQ: FaqEntry[] = [
  { id: "shipping", q: ["shipping", "delivery", "deliver", "ship", "how long", "arrive"],
    a: "We ship worldwide. Orders leave our warehouse within 1 business day; delivery takes 3–5 business days in the US/EU and 5–10 elsewhere. Shipping is free over $50." },
  { id: "returns", q: ["return", "refund", "exchange", "money back"],
    a: "You can return unworn items within 30 days for a full refund. Start a return by replying with your order ID and I'll pass it to our team." },
  { id: "sizes", q: ["size", "sizing", "fit", "measurements", "small", "large"],
    a: "Our T-shirts and hoodies are regular fit. If you're between sizes, pick the larger one. Full size chart: chest M = 100 cm, L = 106 cm." },
  { id: "payment", q: ["pay", "payment", "card", "stripe", "paypal", "checkout"],
    a: "We accept all major cards through Stripe's secure checkout. You'll get a payment link right after confirming your order." },
  { id: "hours", q: ["hours", "open", "human", "support time", "working hours"],
    a: "Our human support team is online Mon–Fri, 9:00–18:00 (UTC). Outside those hours I can take your details and they'll call you back." },
  { id: "care", q: ["wash", "care", "dryer", "iron"],
    a: "Machine wash cold, inside out. Tumble dry low. Don't iron the print." },
];

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function searchFaq(question: string): { entry: FaqEntry; score: number } | undefined {
  const text = question.toLowerCase();
  const t = new Set(tokens(question));
  let best: { entry: FaqEntry; score: number } | undefined;
  for (const entry of FAQ) {
    const score = entry.q.reduce((s, k) => s + (k.includes(" ") ? (text.includes(k) ? 2 : 0) : t.has(k) ? 1 : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { entry, score };
  }
  return best;
}
