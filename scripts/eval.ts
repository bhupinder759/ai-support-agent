/**
 * Measures intent accuracy on realistic customer messages. Run before every release:
 *   LLM_PROVIDER=rules  npm run eval
 *   LLM_PROVIDER=ollama npm run eval
 *   LLM_PROVIDER=openai npm run eval
 */
import { intentParser } from "../src/agent/llm.js";

const SKUS = ["TSHIRT-BLK-M", "TSHIRT-WHT-L", "HOODIE-GRY-M", "MUG-LOGO", "CAP-NVY"];
const CASES: [string, string][] = [
  ["hi there", "greeting"], ["hello!", "greeting"], ["good morning", "greeting"],
  ["how long does shipping take to Germany?", "faq"], ["do you ship to Canada", "faq"], ["what's your return policy", "faq"],
  ["can I get a refund if it doesn't fit", "faq"], ["which size should I pick, I'm between M and L", "faq"],
  ["do you accept paypal?", "faq"], ["how should I wash the hoodie", "faq"], ["when is your support team online", "faq"],
  ["is delivery free?", "faq"], ["can I exchange for a different size", "faq"],
  ["how much is the grey hoodie", "product"], ["is the white t-shirt in stock?", "product"], ["do you have caps", "product"],
  ["what's the price of the mug", "product"], ["do you sell hoodies in medium", "product"], ["are navy caps available", "product"],
  ["I want 2 black t-shirts", "order"], ["I'd like to buy the grey hoodie", "order"], ["order 3 navy caps please", "order"],
  ["can I purchase a mug", "order"], ["get me one white tee size L", "order"], ["I'll take the hoodie", "order"],
  ["where is my order ord_1a2b3c4d", "order_status"], ["track ord_9f8e7d6c", "order_status"], ["what's the status of my order", "order_status"],
  ["I want to talk to a human", "human"], ["this is ridiculous, I want to complain", "human"], ["can someone call me", "human"],
  ["let me speak to a manager", "human"], ["connect me with an agent", "human"],
  ["yes", "confirm"], ["yes please place it", "confirm"], ["confirm", "confirm"],
  ["no", "cancel"], ["cancel that", "cancel"], ["never mind", "cancel"], ["stop", "cancel"],
];

const parser = intentParser();
let ok = 0;
const misses: string[] = [];
for (const [text, want] of CASES) {
  const got = (await parser.parse(text, SKUS)).intent;
  if (got === want) ok++;
  else misses.push(`  "${text}" → ${got} (want ${want})`);
}
console.log(`${parser.name}: ${ok}/${CASES.length} = ${((ok / CASES.length) * 100).toFixed(1)}% intent accuracy`);
if (misses.length) console.log("misses:\n" + misses.join("\n"));
