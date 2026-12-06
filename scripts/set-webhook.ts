/**
 * Registers the Telegram webhook and the bot's command list.
 * Needs TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and APP_URL.
 * Usage: npm run telegram:webhook   (add --info to only print the current state)
 */
import { createTelegramClient } from "../src/lib/telegram/client";
import { isValidSecretFormat } from "../src/lib/telegram/webhook";

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const appUrl = process.env.APP_URL?.replace(/\/+$/, "");
  if (!token) throw new Error("Set TELEGRAM_BOT_TOKEN");
  const tg = createTelegramClient(token);

  if (!process.argv.includes("--info")) {
    if (!isValidSecretFormat(secret)) throw new Error("TELEGRAM_WEBHOOK_SECRET must be 32-256 characters of A-Z a-z 0-9 _ -");
    if (!appUrl?.startsWith("https://")) throw new Error("APP_URL must be the https address of the deployment");
    await tg.call("setWebhook", {
      url: `${appUrl}/api/telegram/webhook`,
      secret_token: secret,
      allowed_updates: ["message", "callback_query", "my_chat_member"],
      max_connections: 20,
    });
    await tg.call("setMyCommands", {
      commands: [{ command: "start", description: "منوی اصلی" }],
      language_code: "fa",
    });
    await tg.call("setMyCommands", { commands: [{ command: "start", description: "Main menu" }] });
    console.log("Webhook registered.");
  }

  const me = await tg.call<{ username: string }>("getMe", {});
  const info = await tg.call<{ url: string; pending_update_count: number; last_error_message?: string }>("getWebhookInfo", {});
  console.log(`Bot: @${me.username}  (set TELEGRAM_BOT_USERNAME=${me.username})`);
  console.log(`Webhook: ${info.url || "(none)"}  pending: ${info.pending_update_count}`);
  if (info.last_error_message) console.log(`Last error: ${info.last_error_message}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
