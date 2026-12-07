/**
 * Registers the Telegram webhook and the bot's command list.
 * Needs TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and APP_URL.
 * Usage: npm run telegram:webhook   (add --info to only print the current state)
 * The same can be done from the panel: Settings → "ثبت Webhook ربات".
 */
import { createTelegramClient } from "../src/lib/telegram/client";
import { registerWebhook, webhookStatus } from "../src/lib/telegram/setup";

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Set TELEGRAM_BOT_TOKEN");
  const tg = createTelegramClient(token);
  if (!process.argv.includes("--info")) {
    await registerWebhook(tg, process.env.APP_URL ?? null, process.env.TELEGRAM_WEBHOOK_SECRET);
    console.log("Webhook registered.");
  }
  const s = await webhookStatus(tg);
  console.log(`Bot: @${s.username}  (set TELEGRAM_BOT_USERNAME=${s.username})`);
  console.log(`Webhook: ${s.url || "(none)"}  pending: ${s.pending}`);
  if (s.lastError) console.log(`Last error: ${s.lastError}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
