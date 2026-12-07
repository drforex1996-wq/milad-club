/**
 * Webhook registration and status, shared by the panel (settings page) and
 * scripts/set-webhook.ts, so the webhook can be registered without a shell.
 */
import type { TelegramClient } from "./client";
import { isValidSecretFormat } from "./webhook";

export const WEBHOOK_PATH = "/api/telegram/webhook";

export async function registerWebhook(tg: TelegramClient, appUrl: string | null, secret: string | undefined): Promise<string> {
  if (!isValidSecretFormat(secret)) throw new Error("TELEGRAM_WEBHOOK_SECRET باید ۳۲ تا ۲۵۶ نویسه از A-Z a-z 0-9 _ - باشد.");
  const base = appUrl?.replace(/\/+$/, "");
  if (!base?.startsWith("https://")) throw new Error("آدرس https سایت (APP_URL) مشخص نیست.");
  const url = `${base}${WEBHOOK_PATH}`;
  await tg.call("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "callback_query", "my_chat_member"], max_connections: 20 });
  await tg.call("setMyCommands", { commands: [{ command: "start", description: "منوی اصلی" }], language_code: "fa" });
  await tg.call("setMyCommands", { commands: [{ command: "start", description: "Main menu" }] });
  return url;
}

export interface WebhookStatus {
  username: string;
  url: string;
  pending: number;
  lastError: string | null;
  lastErrorAt: Date | null;
}

export async function webhookStatus(tg: TelegramClient): Promise<WebhookStatus> {
  const me = await tg.call<{ username: string }>("getMe", {});
  const info = await tg.call<{ url: string; pending_update_count: number; last_error_message?: string; last_error_date?: number }>("getWebhookInfo", {});
  return {
    username: me.username,
    url: info.url,
    pending: info.pending_update_count,
    lastError: info.last_error_message ?? null,
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000) : null,
  };
}
