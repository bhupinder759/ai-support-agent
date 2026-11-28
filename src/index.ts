import { startTelegram } from "./channels/telegram.js";
import { config } from "./config.js";
import { buildApp } from "./server.js";

const { app, agent } = buildApp();

if (config.telegramToken) {
  await startTelegram(app, agent, { token: config.telegramToken, publicUrl: config.publicUrl || undefined });
}

app.listen(config.port, () => {
  console.log(`AI support agent on http://localhost:${config.port}  (LLM: ${config.llmProvider})`);
});
