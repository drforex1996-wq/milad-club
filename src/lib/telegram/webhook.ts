import { safeEqual } from "../crypto";
import type { TgUpdate } from "./types";

export const SECRET_HEADER = "x-telegram-bot-api-secret-token";

/** Telegram allows 1-256 characters of A-Z, a-z, 0-9, _ and -. */
export function isValidSecretFormat(secret: string | undefined): secret is string {
  return !!secret && /^[A-Za-z0-9_-]{32,256}$/.test(secret);
}

export function verifyWebhookSecret(received: string | null | undefined, expected: string): boolean {
  if (!received || !isValidSecretFormat(expected)) return false;
  return safeEqual(received, expected);
}

/** Structural check before an update reaches the bot. */
export function parseUpdate(body: unknown): TgUpdate | null {
  if (!body || typeof body !== "object") return null;
  const u = body as Partial<TgUpdate>;
  if (typeof u.update_id !== "number" || !Number.isSafeInteger(u.update_id)) return null;
  return u as TgUpdate;
}
