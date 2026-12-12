/**
 * Telegram Mini App authentication. The Mini App sends Telegram's signed
 * initData with every request; the server checks the HMAC with the bot
 * token (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
 * and maps the Telegram user to a linked, active member. No password,
 * no cookie: identity comes from Telegram on every call.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "../db-types";

export const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

export class MiniAuthError extends Error {
  constructor(readonly status: 401 | 403, message: string) { super(message); }
}

/** Returns the Telegram user id if initData is authentic and fresh. */
export function verifyInitData(initData: string | null | undefined, botToken: string, now = new Date(), maxAge = INIT_DATA_MAX_AGE_SECONDS): number {
  if (!initData || initData.length > 4096) throw new MiniAuthError(401, "برنامه را از داخل ربات باز کنید.");
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new MiniAuthError(401, "امضای تلگرام معتبر نیست.");
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(check).digest();
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new MiniAuthError(401, "امضای تلگرام معتبر نیست.");
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now.getTime() / 1000 - authDate > maxAge) throw new MiniAuthError(401, "نشست منقضی شده است؛ برنامه را دوباره از ربات باز کنید.");
  let user: { id?: unknown } | null = null;
  try { user = JSON.parse(params.get("user") ?? "null"); } catch { user = null; }
  const id = Number(user?.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new MiniAuthError(401, "کاربر تلگرام مشخص نیست.");
  return id;
}

export interface MiniUser { userId: string; fullName: string; isAdmin: boolean }

/** A linked, active member who may edit the calendar (admins always). */
export async function resolveCalendarEditor(db: Db, telegramUserId: number): Promise<MiniUser> {
  const [u] = await db.query<{ id: string; full_name: string; role: string; status: string; can_edit_calendar: boolean; on: boolean }>(
    `select u.id, u.full_name, u.role, u.status, u.can_edit_calendar, feature_enabled_for('content_calendar', u.id) as on
       from telegram_accounts t join users u on u.id = t.user_id
      where t.telegram_user_id = $1::bigint and t.unlinked_at is null and u.deleted_at is null`, [telegramUserId]);
  if (!u) throw new MiniAuthError(403, "حساب تلگرام شما به سیستم متصل نیست. از مدیر لینک دعوت بگیرید.");
  if (u.status !== "active") throw new MiniAuthError(403, "حساب شما غیرفعال است.");
  if (!u.on) throw new MiniAuthError(403, "تقویم محتوایی برای شما فعال نیست.");
  const isAdmin = u.role === "ADMIN";
  if (!isAdmin && !u.can_edit_calendar) throw new MiniAuthError(403, "اجازه ویرایش تقویم برای شما فعال نشده است.");
  return { userId: u.id, fullName: u.full_name, isAdmin };
}
