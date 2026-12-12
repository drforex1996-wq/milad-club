/** Request handling shared by the Mini App API routes. */
import { getDb } from "../db";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { MiniAuthError, resolveCalendarEditor, verifyInitData, type MiniUser } from "./auth";

export const INIT_DATA_HEADER = "x-telegram-init-data";

export async function miniHandler(req: Request, fn: (db: Db, user: MiniUser) => Promise<unknown>): Promise<Response> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return Response.json({ error: "ربات هنوز تنظیم نشده است." }, { status: 503 });
  try {
    const telegramId = verifyInitData(req.headers.get(INIT_DATA_HEADER), token);
    const db = getDb();
    const user = await resolveCalendarEditor(db, telegramId);
    const result = await fn(db, user);
    return Response.json(result ?? { ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof MiniAuthError) return Response.json({ error: err.message }, { status: err.status });
    if (err instanceof DomainError) return Response.json({ error: err.message }, { status: 400 });
    console.error("mini app error", err);
    return Response.json({ error: "خطایی رخ داد. دوباره امتحان کنید." }, { status: 500 });
  }
}

export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 64_000) throw new DomainError("درخواست بیش از حد بزرگ است.");
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    throw new DomainError("درخواست نامعتبر است.");
  }
}
