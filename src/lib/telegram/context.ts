import type { Db } from "../db-types";
import { TelegramApiError, type TelegramClient } from "./client";
import type { Role } from "./menus";
import type { MemberProfile } from "./texts";
import type { InlineKeyboard, TgCallbackQuery, TgMessage } from "./types";
import type { View } from "./views";

export interface Member {
  userId: string;
  fullName: string;
  role: Role;
  status: "active" | "inactive";
  /** May open the social media calendar Mini App (admins always can). */
  canEditCalendar?: boolean;
}

/** Everything a handler needs for one update. */
export interface Ctx {
  db: Db;
  tg: TelegramClient;
  member: Member;
  enabled: Set<string>;
  chatId: number;
  now: Date;
  panelUrl: string | null;
  /** The message that carried the pressed button, if any (edited in place). */
  message?: TgMessage;
  callback?: TgCallbackQuery;
  answered: boolean;
  getProfile: (userId: string) => Promise<MemberProfile | null>;
}

export async function send(ctx: Pick<Ctx, "tg" | "chatId">, text: string, keyboard?: InlineKeyboard): Promise<number | null> {
  const r = await ctx.tg.call<{ message_id: number }>("sendMessage", {
    chat_id: ctx.chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true },
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
  return r?.message_id ?? null;
}

/** Edit the message the button belongs to; send a new one when that is not possible. */
export async function show(ctx: Ctx, view: View): Promise<void> {
  if (ctx.message) {
    try {
      await ctx.tg.call("editMessageText", {
        chat_id: ctx.chatId, message_id: ctx.message.message_id, text: view.text, parse_mode: "HTML",
        link_preview_options: { is_disabled: true }, reply_markup: view.keyboard,
      });
      return;
    } catch (err) {
      if (err instanceof TelegramApiError && err.isNotModified) return;
      if (!(err instanceof TelegramApiError) || err.errorCode !== 400) throw err;
    }
  }
  await send(ctx, view.text, view.keyboard);
}

export async function answer(ctx: Ctx, text?: string, alert = false): Promise<void> {
  if (!ctx.callback || ctx.answered) return;
  ctx.answered = true;
  try {
    await ctx.tg.call("answerCallbackQuery", { callback_query_id: ctx.callback.id, ...(text ? { text: text.slice(0, 190), show_alert: alert } : {}) });
  } catch (err) {
    if (!(err instanceof TelegramApiError && err.errorCode === 400)) throw err;
  }
}
