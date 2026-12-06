import { sha256Hex } from "../crypto";
import { usableFeatures } from "../features/registry";
import { TelegramApiError, type TelegramClient } from "./client";
import { backKeyboard, isActionAllowed, mainMenuKeyboard, type Role } from "./menus";
import { T, helpText, menuText, profileText, welcomeText, type MemberProfile } from "./texts";
import type { InlineKeyboard, TgCallbackQuery, TgMessage, TgUpdate, TgUser } from "./types";

export interface LinkedMember {
  userId: string;
  fullName: string;
  role: Role;
  status: "active" | "inactive";
}

export type RedeemResult =
  | "ok" | "already_linked" | "invalid" | "expired" | "revoked" | "used"
  | "user_inactive" | "telegram_linked_elsewhere" | "user_linked_elsewhere";

/** Everything the bot needs from the database. Implemented in src/lib/repo/bot-store.ts. */
export interface BotStore {
  claimUpdate(updateId: number, kind: string, telegramUserId: number | null): Promise<boolean>;
  finishUpdate(updateId: number, status: "done" | "failed" | "ignored", error?: string): Promise<void>;
  findMemberByTelegramId(telegramUserId: number): Promise<LinkedMember | null>;
  redeemInvitation(tokenHash: string, user: TgUser, chatId: number): Promise<{ result: RedeemResult; userId: string | null }>;
  enabledFeatures(userId: string): Promise<string[]>;
  touchActivity(userId: string): Promise<void>;
  setBlocked(telegramUserId: number, blocked: boolean): Promise<void>;
  getProfile(userId: string): Promise<MemberProfile | null>;
}

export interface BotDeps {
  store: BotStore;
  tg: TelegramClient;
  /** Absolute URL of the admin panel, shown to admins as a button. */
  panelUrl: string | null;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type HandleOutcome = "done" | "ignored" | "duplicate" | "failed";

const START_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

function kindOf(u: TgUpdate): { kind: string; user: TgUser | null } {
  if (u.message) return { kind: "message", user: u.message.from ?? null };
  if (u.callback_query) return { kind: "callback_query", user: u.callback_query.from };
  if (u.my_chat_member) return { kind: "my_chat_member", user: u.my_chat_member.from };
  return { kind: "other", user: null };
}

export async function handleUpdate(update: TgUpdate, deps: BotDeps): Promise<HandleOutcome> {
  const { kind, user } = kindOf(update);
  // Updates we never act on are dropped without touching the database.
  if (kind === "other" || !user || user.is_bot) return "ignored";

  const claimed = await deps.store.claimUpdate(update.update_id, kind, user.id);
  if (!claimed) return "duplicate";

  try {
    let outcome: "done" | "ignored" = "done";
    if (update.message) outcome = await onMessage(update.message, user, deps);
    else if (update.callback_query) await onCallback(update.callback_query, deps);
    else if (update.my_chat_member) await onChatMember(update, deps);
    await deps.store.finishUpdate(update.update_id, outcome);
    return outcome;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.log?.("telegram update failed", { updateId: update.update_id, kind, error: message });
    if (err instanceof TelegramApiError && err.isBlocked) await deps.store.setBlocked(user.id, true).catch(() => {});
    await deps.store.finishUpdate(update.update_id, "failed", message.slice(0, 500)).catch(() => {});
    return "failed";
  }
}

async function send(deps: BotDeps, chatId: number, text: string, keyboard?: InlineKeyboard) {
  await deps.tg.call("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
}

/** Edit the menu message in place; fall back to a new message if it cannot be edited. */
async function show(deps: BotDeps, msg: TgMessage | undefined, chatId: number, text: string, keyboard: InlineKeyboard) {
  if (msg) {
    try {
      await deps.tg.call("editMessageText", {
        chat_id: chatId,
        message_id: msg.message_id,
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: keyboard,
      });
      return;
    } catch (err) {
      if (err instanceof TelegramApiError && err.isNotModified) return;
      if (!(err instanceof TelegramApiError) || err.errorCode !== 400) throw err;
    }
  }
  await send(deps, chatId, text, keyboard);
}

async function enabledSet(deps: BotDeps, userId: string): Promise<Set<string>> {
  return usableFeatures(await deps.store.enabledFeatures(userId));
}

async function onMessage(msg: TgMessage, user: TgUser, deps: BotDeps): Promise<"done" | "ignored"> {
  // Phase 1 works in private chats only; never answer in groups.
  if (msg.chat.type !== "private") return "ignored";
  const chatId = msg.chat.id;
  const text = (msg.text ?? "").trim();

  const startMatch = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
  const payload = startMatch?.[1];

  if (payload) {
    if (!START_TOKEN.test(payload)) {
      await send(deps, chatId, T.invite.invalid);
      return "done";
    }
    const { result, userId } = await deps.store.redeemInvitation(sha256Hex(payload), user, chatId);
    if ((result === "ok" || result === "already_linked") && userId) {
      const member = await deps.store.findMemberByTelegramId(user.id);
      if (member) {
        const enabled = await enabledSet(deps, member.userId);
        await send(deps, chatId, welcomeText(member.fullName, result === "ok"),
          mainMenuKeyboard(member.role, enabled, deps.panelUrl));
        return "done";
      }
    }
    await send(deps, chatId, T.invite[result] ?? T.invite.invalid);
    return "done";
  }

  const member = await deps.store.findMemberByTelegramId(user.id);
  if (!member) {
    await send(deps, chatId, T.notRegistered);
    return "done";
  }
  if (member.status !== "active") {
    await send(deps, chatId, T.inactive);
    return "done";
  }
  await deps.store.touchActivity(member.userId);
  const enabled = await enabledSet(deps, member.userId);
  await send(deps, chatId, startMatch ? welcomeText(member.fullName, false) : menuText(member.fullName),
    mainMenuKeyboard(member.role, enabled, deps.panelUrl));
  return "done";
}

async function answer(deps: BotDeps, cb: TgCallbackQuery, text?: string, alert = false) {
  try {
    await deps.tg.call("answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text, show_alert: alert } : {}) });
  } catch (err) {
    // A stale callback (older than ~15 minutes) cannot be answered; not an error for us.
    if (!(err instanceof TelegramApiError && err.errorCode === 400)) throw err;
  }
}

async function onCallback(cb: TgCallbackQuery, deps: BotDeps) {
  const chatId = cb.message?.chat.id ?? cb.from.id;
  if (cb.message && cb.message.chat.type !== "private") {
    await answer(deps, cb);
    return;
  }

  // Every callback is re-authorised from the Telegram user id; callback data is never trusted.
  const member = await deps.store.findMemberByTelegramId(cb.from.id);
  if (!member) {
    await answer(deps, cb, T.noAccess, true);
    return;
  }
  if (member.status !== "active") {
    await answer(deps, cb, T.inactive, true);
    return;
  }
  await deps.store.touchActivity(member.userId);
  const enabled = await enabledSet(deps, member.userId);
  const action = (cb.data ?? "").slice(0, 64);

  if (action === "menu") {
    await answer(deps, cb);
    await show(deps, cb.message, chatId, menuText(member.fullName), mainMenuKeyboard(member.role, enabled, deps.panelUrl));
    return;
  }

  if (!isActionAllowed(action, member.role, enabled)) {
    // Disabled feature, a later phase, or forged data: refuse and refresh the menu.
    await answer(deps, cb, T.featureOff, true);
    await show(deps, cb.message, chatId, menuText(member.fullName), mainMenuKeyboard(member.role, enabled, deps.panelUrl));
    return;
  }

  switch (action) {
    case "profile": {
      const profile = await deps.store.getProfile(member.userId);
      await answer(deps, cb);
      await show(deps, cb.message, chatId, profile ? profileText(profile) : T.error, backKeyboard());
      return;
    }
    case "help": {
      await answer(deps, cb);
      await show(deps, cb.message, chatId, helpText(member.role === "ADMIN"), backKeyboard());
      return;
    }
    default:
      // Allowed by the menu but no handler: a programming error, not a user error.
      throw new Error(`no handler for action ${action}`);
  }
}

async function onChatMember(update: TgUpdate, deps: BotDeps) {
  const ev = update.my_chat_member!;
  if (ev.chat.type !== "private") return;
  const status = ev.new_chat_member.status;
  if (status === "kicked") await deps.store.setBlocked(ev.from.id, true);
  else if (status === "member") await deps.store.setBlocked(ev.from.id, false);
}
