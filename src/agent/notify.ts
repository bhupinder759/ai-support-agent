import { config } from "../config.js";

export interface Handoff { chatId: string; name: string; phone: string; issue: string; preferredTime: string; transcript: string[] }
export type Notifier = (h: Handoff) => Promise<void>;

/** Sends the human-handover alert to the support team's Telegram chat (or the console in dev). */
export const telegramNotifier: Notifier = async (h) => {
  const text = `🙋 Human handover needed\nCustomer: ${h.name} · ${h.phone}\nIssue: ${h.issue}\nPreferred time: ${h.preferredTime}\nChat: ${h.chatId}\n\nLast messages:\n${h.transcript.slice(-8).join("\n")}`;
  if (!config.telegramToken || !config.supportChatId) {
    console.log("[handoff]", text);
    return;
  }
  const res = await fetch(`https://api.telegram.org/bot${config.telegramToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: config.supportChatId, text }),
    signal: AbortSignal.timeout(4_000), // the acceptance criterion is < 5 s, so fail fast and log
  });
  if (!res.ok) console.error("[handoff] telegram error", res.status, await res.text());
};
