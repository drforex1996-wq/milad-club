/** A small driver for bot conversations in integration tests. */
import type { Db } from "../../src/lib/db-types";
import { createBotStore } from "../../src/lib/repo/bot-store";
import { handleUpdate } from "../../src/lib/telegram/bot";
import type { TelegramClient } from "../../src/lib/telegram/client";
import type { InlineButton, TgMessage, TgUpdate } from "../../src/lib/telegram/types";

export interface Call { method: string; params: Record<string, any> }

export function bot(db: Db, now: () => Date, phase?: number) {
  const calls: Call[] = [];
  const tg: TelegramClient = {
    async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
      calls.push({ method, params: params as Record<string, any> });
      return { message_id: 1000 + calls.length } as T;
    },
  };
  const deps = { store: createBotStore(db), db, tg, panelUrl: "https://panel.test", now, ...(phase ? { phase } : {}) };
  let seq = 900_000;
  const lastQuery = new Map<number, string>();
  const from = (id: number) => ({ id, is_bot: false, first_name: "u" });
  const texts = (id: number) => calls.filter((c) => c.params.chat_id === id && (c.method === "sendMessage" || c.method === "editMessageText"));

  return {
    tg, calls,
    async press(id: number, data: string) {
      lastQuery.set(id, `q${seq + 1}`);
      await handleUpdate({ update_id: ++seq, callback_query: { id: `q${seq}`, from: from(id), data, message: { message_id: 5, chat: { id, type: "private" }, date: 0 } } } as TgUpdate, deps);
    },
    async send(id: number, msg: Partial<TgMessage>) {
      await handleUpdate({ update_id: ++seq, message: { message_id: seq, from: from(id), chat: { id, type: "private" }, date: 0, ...msg } } as TgUpdate, deps);
    },
    async say(id: number, text: string) { await this.send(id, { text }); },
    last(id: number): string { return texts(id).at(-1)?.params.text ?? ""; },
    buttons(id: number): InlineButton[] { return (texts(id).at(-1)?.params.reply_markup?.inline_keyboard ?? []).flat(); },
    /** Alerts shown for this user's most recent button press. */
    alerts(id: number): Call[] {
      return calls.filter((c) => c.method === "answerCallbackQuery" && c.params.show_alert && c.params.callback_query_id === lastQuery.get(id));
    },
  };
}
