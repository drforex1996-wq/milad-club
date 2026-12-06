import { safeEqual } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import "@/lib/phases";
import { tick } from "@/lib/scheduler/tick";
import { createTelegramClient } from "@/lib/telegram/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduler entry point, called every minute by Vercel Cron (Pro) or an
 * external scheduler. Authorised with CRON_SECRET:
 *   Authorization: Bearer <CRON_SECRET>   (Vercel Cron sends this)
 *   or header x-cron-secret: <CRON_SECRET>
 */
async function handle(req: Request): Promise<Response> {
  const secret = env.cronSecret;
  if (!secret) return new Response("CRON_SECRET not configured", { status: 503 });
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-cron-secret") ?? "";
  if (!safeEqual(auth, secret)) return new Response("unauthorized", { status: 401 });

  const result = await tick(getDb(), createTelegramClient(env.telegramBotToken));
  if (result.errors.length) console.error("[cron] errors", result.errors);
  return Response.json(result);
}

export const GET = handle;
export const POST = handle;
