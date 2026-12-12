import { sha256Hex } from "../crypto";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { CURRENT_PHASE, usableFeatures } from "../features/registry";
import { TelegramApiError, type TelegramClient } from "./client";
import { answer, send, show, type Ctx, type Member } from "./context";
import * as admin from "./handlers/admin";
import * as member from "./handlers/member";
import * as pub from "./handlers/publication";
import * as reports from "./handlers/reports";
import { backKeyboard, mainMenuKeyboard, menuWithCalendar, type Role } from "./menus";
import { clearState, getState } from "./session";
import { T, helpText, menuText, profileText, welcomeText, type MemberProfile } from "./texts";
import type { TgCallbackQuery, TgMessage, TgUpdate, TgUser } from "./types";

export interface LinkedMember extends Member {}

export type RedeemResult =
  | "ok" | "already_linked" | "invalid" | "expired" | "revoked" | "used"
  | "user_inactive" | "telegram_linked_elsewhere" | "user_linked_elsewhere";

/** Database operations used by the core of the bot. Implemented in src/lib/repo/bot-store.ts. */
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
  db: Db;
  tg: TelegramClient;
  /** Absolute URL of the admin panel, shown to admins as a button. */
  panelUrl: string | null;
  now?: () => Date;
  phase?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type HandleOutcome = "done" | "ignored" | "duplicate" | "failed";

const START_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * Who may press what. Every callback is checked against this table using
 * the member's role and the features effective for them right now.
 * Unknown callbacks are refused.
 */
const PERMS: Record<string, { any: string[]; admin?: boolean }> = {
  menu: { any: ["authentication"] },
  profile: { any: ["team_management"] },
  help: { any: ["authentication"] },
  today: { any: ["content_calendar", "task_management"] },
  tomorrow: { any: ["content_calendar", "task_management"] },
  after: { any: ["content_calendar", "task_management"] },
  day: { any: ["content_calendar", "task_management"] },
  tasks: { any: ["task_management"] },
  t: { any: ["task_management"] },
  ts: { any: ["task_management"] },
  tp: { any: ["task_management"] },
  blocker: { any: ["task_management"] },
  bt: { any: ["task_management"] },
  bc: { any: ["task_management"] },
  bn: { any: ["task_management"] },
  tr: { any: ["task_management"] },
  report: { any: ["interactive_reporting", "daily_checkout"] },
  rs: { any: ["interactive_reporting", "daily_checkout", "midday_check"] },
  rq: { any: ["interactive_reporting", "daily_checkout", "midday_check"] },
  rm: { any: ["interactive_reporting", "daily_checkout", "midday_check"] },
  rt: { any: ["interactive_reporting", "daily_checkout", "midday_check"] },
  w: { any: ["daily_warmup"] },
  pub: { any: ["publication_tracking"] },
  pv: { any: ["publication_tracking"] },
  ps: { any: ["publication_tracking"] },
  pr: { any: ["publication_tracking"] },
  po: { any: ["publication_tracking"] },
  pp: { any: ["publication_tracking"] },
  pk: { any: ["publication_tracking"] },
  a_today: { any: ["task_management"], admin: true },
  a_calendar: { any: ["content_calendar"], admin: true },
  ac: { any: ["content_calendar"], admin: true },
  a_followup: { any: ["delay_alerts"], admin: true },
  a_broadcast: { any: ["team_management"], admin: true },
  ab: { any: ["team_management"], admin: true },
  abc: { any: ["team_management"], admin: true },
  abx: { any: ["team_management"], admin: true },
};

/** Extra permission entries registered by later phases. */
export function registerPermissions(extra: Record<string, { any: string[]; admin?: boolean }>) {
  Object.assign(PERMS, extra);
}

type CallbackHandler = (ctx: Ctx, args: string[]) => Promise<void>;
const EXTRA_CALLBACKS: Record<string, CallbackHandler> = {};
type InputHandler = (ctx: Ctx, state: import("./session").BotState | null, msg: TgMessage) => Promise<boolean>;
const EXTRA_INPUT: InputHandler[] = [];
type GroupHook = (db: Db, chatId: number, title: string | null, status: string, addedBy: number) => Promise<void>;
const GROUP_HOOKS: GroupHook[] = [];

/** Called when the bot is added to or removed from a group. */
export function registerGroupHook(fn: GroupHook) {
  GROUP_HOOKS.push(fn);
}

/** Lets later phases add callback handlers and text/media input handlers. */
export function registerHandlers(callbacks: Record<string, CallbackHandler>, input?: InputHandler) {
  Object.assign(EXTRA_CALLBACKS, callbacks);
  if (input) EXTRA_INPUT.push(input);
}

export function isAllowed(head: string, role: Role, enabled: ReadonlySet<string>): boolean {
  const p = PERMS[head];
  if (!p) return false;
  if (p.admin && role !== "ADMIN") return false;
  return p.any.some((f) => enabled.has(f));
}

function kindOf(u: TgUpdate): { kind: string; user: TgUser | null } {
  if (u.message) return { kind: "message", user: u.message.from ?? null };
  if (u.callback_query) return { kind: "callback_query", user: u.callback_query.from };
  if (u.my_chat_member) return { kind: "my_chat_member", user: u.my_chat_member.from };
  return { kind: "other", user: null };
}

export async function handleUpdate(update: TgUpdate, deps: BotDeps): Promise<HandleOutcome> {
  const { kind, user } = kindOf(update);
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

async function enabledFor(deps: BotDeps, userId: string): Promise<Set<string>> {
  return usableFeatures(await deps.store.enabledFeatures(userId), deps.phase ?? CURRENT_PHASE);
}

function context(deps: BotDeps, m: Member, enabled: Set<string>, chatId: number, extra: Partial<Ctx> = {}): Ctx {
  return {
    db: deps.db, tg: deps.tg, member: m, enabled, chatId, now: deps.now?.() ?? new Date(), panelUrl: deps.panelUrl, answered: false,
    getProfile: (id) => deps.store.getProfile(id), ...extra,
  };
}

async function menu(ctx: Ctx, phase: number, intro?: string) {
  const keyboard = menuWithCalendar(mainMenuKeyboard(ctx.member.role, ctx.enabled, ctx.panelUrl, phase), {
    canEdit: ctx.member.role === "ADMIN" || !!ctx.member.canEditCalendar, appUrl: ctx.panelUrl, enabled: ctx.enabled,
  });
  const view = { text: intro ?? menuText(ctx.member.fullName), keyboard };
  if (ctx.callback) await show(ctx, view);
  else await send(ctx, view.text, view.keyboard);
}

async function onMessage(msg: TgMessage, user: TgUser, deps: BotDeps): Promise<"done" | "ignored"> {
  if (msg.chat.type !== "private") return "ignored";
  const chatId = msg.chat.id;
  const text = (msg.text ?? "").trim();
  const phase = deps.phase ?? CURRENT_PHASE;
  const startMatch = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
  const payload = startMatch?.[1];
  const reply = (t: string) => send({ tg: deps.tg, chatId }, t);

  if (payload) {
    if (!START_TOKEN.test(payload)) { await reply(T.invite.invalid); return "done"; }
    const { result, userId } = await deps.store.redeemInvitation(sha256Hex(payload), user, chatId);
    if ((result === "ok" || result === "already_linked") && userId) {
      const m = await deps.store.findMemberByTelegramId(user.id);
      if (m) {
        const ctx = context(deps, m, await enabledFor(deps, m.userId), chatId);
        await menu(ctx, phase, welcomeText(m.fullName, result === "ok"));
        return "done";
      }
    }
    await reply(T.invite[result] ?? T.invite.invalid);
    return "done";
  }

  const m = await deps.store.findMemberByTelegramId(user.id);
  if (!m) { await reply(T.notRegistered); return "done"; }
  if (m.status !== "active") { await reply(T.inactive); return "done"; }
  await deps.store.touchActivity(m.userId);
  const ctx = context(deps, m, await enabledFor(deps, m.userId), chatId);

  if (startMatch || text === "/menu") {
    await clearState(deps.db, m.userId);
    await menu(ctx, phase, startMatch ? welcomeText(m.fullName, false) : undefined);
    return "done";
  }

  const state = await getState(deps.db, m.userId);
  const hasMedia = !!(msg.photo || msg.video || msg.document || msg.audio || msg.voice || msg.animation);
  if (state || hasMedia) {
    try {
      if (await routeInput(ctx, state, msg, text)) return "done";
    } catch (err) {
      if (err instanceof DomainError) { await send(ctx, `⚠️ ${err.message}`); return "done"; }
      throw err;
    }
  }
  await menu(ctx, phase);
  return "done";
}

/** A message while the bot waits for input. Returns false to fall back to the menu. */
async function routeInput(ctx: Ctx, state: import("./session").BotState | null, msg: TgMessage, text: string): Promise<boolean> {
  if (state && (await reports.onReportInput(ctx, state, msg))) return true;
  for (const h of EXTRA_INPUT) if (await h(ctx, state, msg)) return true;
  if (!text || !state) return false;
  switch (state.kind) {
    case "blocker_text":
      if (!ctx.enabled.has("task_management")) return false;
      await member.submitBlocker(ctx, state, text.slice(0, 2000));
      return true;
    case "time_reason":
      if (!ctx.enabled.has("task_management")) return false;
      await member.submitTimeRequest(ctx, state, text.slice(0, 1000));
      return true;
    case "broadcast_text":
      if (ctx.member.role !== "ADMIN") return false;
      await admin.onBroadcastText(ctx, state, text);
      return true;
    default:
      if (ctx.enabled.has("publication_tracking") && (await pub.onPubInput(ctx, state, text))) return true;
      return false;
  }
}

async function onCallback(cbq: TgCallbackQuery, deps: BotDeps) {
  const chatId = cbq.message?.chat.id ?? cbq.from.id;
  const answerBare = async (text?: string, alert = false) => {
    try {
      await deps.tg.call("answerCallbackQuery", { callback_query_id: cbq.id, ...(text ? { text, show_alert: alert } : {}) });
    } catch (err) {
      if (!(err instanceof TelegramApiError && err.errorCode === 400)) throw err;
    }
  };
  if (cbq.message && cbq.message.chat.type !== "private") { await answerBare(); return; }

  // Every callback is re-authorised from the Telegram user id; callback data is never trusted.
  const m = await deps.store.findMemberByTelegramId(cbq.from.id);
  if (!m) { await answerBare(T.noAccess, true); return; }
  if (m.status !== "active") { await answerBare(T.inactive, true); return; }
  await deps.store.touchActivity(m.userId);
  const phase = deps.phase ?? CURRENT_PHASE;
  const ctx = context(deps, m, await enabledFor(deps, m.userId), chatId, { message: cbq.message, callback: cbq });

  const data = (cbq.data ?? "").slice(0, 64);
  const [head, ...args] = data.split(":");

  if (!isAllowed(head, m.role, ctx.enabled)) {
    // Disabled feature, a later phase, or forged data: refuse and refresh the menu.
    await answer(ctx, T.featureOff, true);
    await menu(ctx, phase);
    return;
  }

  try {
    await dispatch(ctx, head, args, phase);
  } catch (err) {
    if (err instanceof DomainError) {
      await answer(ctx, err.message, true);
      return;
    }
    throw err;
  } finally {
    await answer(ctx);
  }
}

async function dispatch(ctx: Ctx, head: string, a: string[], phase: number) {
  const n = (i: number) => Number(a[i]);
  switch (head) {
    case "menu":
      await clearState(ctx.db, ctx.member.userId);
      await answer(ctx);
      return menu(ctx, phase);
    case "profile": {
      const p = await ctx.getProfile(ctx.member.userId);
      await answer(ctx);
      return show(ctx, { text: p ? profileText(p) : T.error, keyboard: backKeyboard() });
    }
    case "help":
      await answer(ctx);
      return show(ctx, { text: helpText(ctx.member.role === "ADMIN"), keyboard: backKeyboard() });
    case "today": return member.onDay(ctx, 0);
    case "tomorrow": return member.onDay(ctx, 1);
    case "after": return member.onDay(ctx, 2);
    case "day": return member.onDay(ctx, n(0));
    case "tasks": return member.onTasks(ctx);
    case "t": return member.onTask(ctx, a[0]);
    case "ts": return member.onTaskStatus(ctx, a[0], a[1]);
    case "tp": return member.onTaskProgress(ctx, a[0], n(1));
    case "blocker": return member.onBlockerStart(ctx);
    case "bt": return member.onBlockerTask(ctx, a[0]);
    case "bc": return member.onBlockerCategory(ctx, a[0], n(1));
    case "bn": {
      const state = await getState(ctx.db, ctx.member.userId);
      if (state?.kind !== "blocker_text") { await answer(ctx, "این مرحله دیگر فعال نیست."); return; }
      return member.submitBlocker(ctx, state, null);
    }
    case "tr": return member.onTimeRequestStart(ctx, a[0]);
    case "w": return member.onWarmup(ctx, a[0] === "start" ? "start" : "ack");
    case "report": return reports.onReportMenu(ctx);
    case "rs": return reports.onReportStart(ctx, a[0]);
    case "rq": return reports.onReportAnswer(ctx, a[0], n(1), a[2]);
    case "rm": return reports.onReportMultiToggle(ctx, a[0], n(1), n(2));
    case "rt": return reports.onReportTask(ctx, a[0], a[1], a[2]);
    case "pub": return pub.onPubList(ctx);
    case "pv": return pub.onPubSlot(ctx, a[0]);
    case "ps": return pub.onPubStatus(ctx, a[0], n(1));
    case "pr": return pub.onPubReason(ctx, a[0], n(1));
    case "po": return pub.onOffCalendarStart(ctx);
    case "pp": return pub.onOffCalendarStart(ctx, a[0]);
    case "pk": return pub.onOffCalendarNoLink(ctx, await getState(ctx.db, ctx.member.userId));
    case "a_today": return admin.onAdminToday(ctx);
    case "a_calendar": return admin.onAdminCalendar(ctx, 0);
    case "ac": return admin.onAdminCalendar(ctx, n(0));
    case "a_followup": return admin.onFollowups(ctx);
    case "a_broadcast": return admin.onBroadcastStart(ctx);
    case "ab": return admin.onBroadcastAudience(ctx, a[0], a[1]);
    case "abc": return admin.onBroadcastConfirm(ctx, await getState(ctx.db, ctx.member.userId), true);
    case "abx": return admin.onBroadcastConfirm(ctx, await getState(ctx.db, ctx.member.userId), false);
    default: {
      const extra = EXTRA_CALLBACKS[head];
      if (extra) return extra(ctx, a);
      // Allowed but no handler: a programming error, not a user error.
      throw new Error(`no handler for action ${head}`);
    }
  }
}

async function onChatMember(update: TgUpdate, deps: BotDeps) {
  const ev = update.my_chat_member!;
  if (ev.chat.type === "group" || ev.chat.type === "supergroup") {
    const title = (ev.chat as { title?: string }).title ?? null;
    for (const h of GROUP_HOOKS) await h(deps.db, ev.chat.id, title, ev.new_chat_member.status, ev.from.id);
    return;
  }
  if (ev.chat.type !== "private") return;
  const status = ev.new_chat_member.status;
  if (status === "kicked") await deps.store.setBlocked(ev.from.id, true);
  else if (status === "member") await deps.store.setBlocked(ev.from.id, false);
}
