import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import "@/lib/phases";
import { createBotStore } from "@/lib/repo/bot-store";
import { handleUpdate } from "@/lib/telegram/bot";
import { createTelegramClient, type TelegramClient } from "@/lib/telegram/client";
import { parseUpdate, SECRET_HEADER, verifyWebhookSecret } from "@/lib/telegram/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

let tg: TelegramClient | undefined;

export async function POST(req: Request): Promise<Response> {
  // Only Telegram knows the secret set with setWebhook.
  if (!verifyWebhookSecret(req.headers.get(SECRET_HEADER), env.telegramWebhookSecret)) {
    return new Response("unauthorized", { status: 401 });
  }

  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > 1_000_000) return new Response("too large", { status: 413 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const update = parseUpdate(body);
  if (!update) return new Response("bad request", { status: 400 });

  tg ??= createTelegramClient(env.telegramBotToken);
  const panelUrl = env.appUrl;
  const db = getDb();
  const outcome = await handleUpdate(update, {
    store: createBotStore(db),
    db,
    tg,
    panelUrl,
    log: (msg, extra) => console.error(`[telegram] ${msg}`, extra),
  });

  // Always 200 for processed or failed updates: failures are recorded in
  // telegram_updates; a non-2xx answer would make Telegram retry the same
  // update and block the queue for this bot.
  return Response.json({ ok: true, outcome });
}

export function GET(): Response {
  return new Response("method not allowed", { status: 405 });
}
