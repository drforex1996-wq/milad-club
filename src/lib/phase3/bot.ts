/**
 * Phase 3 bot handlers: media sending and distribution, approval cards and
 * decisions, quality scores from Telegram.
 */
import { tehranNow } from "../dates";
import { DomainError } from "../errors";
import { addComment, decide, getVersion, pendingApprovals, snooze, submitVersion, type VersionInfo } from "../repo/approval";
import {
  acknowledge, addToDraft, attachableContent, cancelDraft, confirmDistribution, linkDraftContent, markDraftForApproval,
  mediaOf, mediaPermissions, needsBroadcast, ownDraft, resolveMediaAudience, type Audience, type Draft,
} from "../repo/media";
import { scoreContent } from "../repo/quality";
import type { TelegramClient } from "../telegram/client";
import { answer, send, show, type Ctx } from "../telegram/context";
import { cb, packId, unpackId } from "../telegram/ids";
import { clearState, getState, setState, type BotState } from "../telegram/session";
import { escapeHtml as esc } from "../telegram/texts";
import type { InlineButton, InlineKeyboard, TgMessage } from "../telegram/types";
import { dateLabel } from "../telegram/views";

const HOME: InlineButton = { text: "🏠 منوی اصلی", callback_data: "menu" };
const kb = (rows: InlineButton[][]): InlineKeyboard => ({ inline_keyboard: rows.filter((r) => r.length) });
const id = (packed: string | undefined) => {
  const v = packed ? unpackId(packed) : null;
  if (!v) throw new DomainError("داده نامعتبر است.");
  return v;
};

// ------------------------------------------------------------------ media
function draftView(d: Draft, canApprove: boolean, approvalOn: boolean): { text: string; keyboard: InlineKeyboard } {
  const p = packId(d.id);
  const types = d.media.map((m) => m.media_type).reduce<Record<string, number>>((a, t) => ({ ...a, [t]: (a[t] ?? 0) + 1 }), {});
  const label: Record<string, string> = { photo: "تصویر", video: "ویدیو", document: "فایل", audio: "صوت", voice: "پیام صوتی", animation: "GIF" };
  return {
    text: `📤 <b>${d.media.length} فایل دریافت شد</b> (${Object.entries(types).map(([t, n]) => `${n} ${label[t] ?? t}`).join("، ")})\n`
      + `محتوای مرتبط: ${d.content_title ? esc(d.content_title) : "—"}\n\nبا این فایل‌ها چه کنم؟`,
    keyboard: kb([
      [{ text: "🔗 اتصال به محتوا", callback_data: cb("md", p, "l") }],
      approvalOn && canApprove ? [{ text: "✅ ارسال برای تأیید مدیر", callback_data: cb("md", p, "a") }] : [],
      [{ text: "📨 ارسال برای افراد", callback_data: cb("md", p, "d") }],
      [{ text: "❌ لغو", callback_data: cb("md", p, "x") }],
    ]),
  };
}

async function showDraft(ctx: Ctx, d: Draft, edit = true) {
  const view = draftView(d, true, ctx.enabled.has("content_approval"));
  if (edit && ctx.callback) await show(ctx, view);
  else await send(ctx, view.text, view.keyboard);
}

export async function onMediaMenu(ctx: Ctx) {
  const perm = await mediaPermissions(ctx.db, ctx.member.userId);
  await answer(ctx);
  await show(ctx, {
    text: perm.canSend
      ? "📤 <b>ارسال محتوا</b>\n\nفایل‌ها (تصویر، ویدیو، فایل، صدا یا آلبوم) را همین‌جا بفرست. بعد مشخص می‌کنی برای تأیید مدیر ارسال شود یا برای چه کسانی.\n\nفایل‌ها روی سرور ذخیره نمی‌شوند و از طریق خود تلگرام منتقل می‌شوند."
      : "📤 مجوز ارسال رسانه برای شما فعال نیست. از ادمین بخواهید آن را در پروفایل شما فعال کند.",
    keyboard: kb([[HOME]]),
  });
}

/** Any media message (no other flow waiting) starts or extends a draft. */
export async function onMediaInput(ctx: Ctx, state: BotState | null, msg: TgMessage): Promise<boolean> {
  if (!mediaOf(msg)) {
    if (state?.kind === "version_note" && msg.text) {
      await submitForApproval(ctx, state.draftId, state.contentId, msg.text.trim().slice(0, 1000));
      return true;
    }
    return false;
  }
  if (state && (state.kind.startsWith("report_") || state.kind.startsWith("idea_"))) return false;
  if (!ctx.enabled.has("smart_media_distribution") && !ctx.enabled.has("content_approval")) return false;
  const perm = await mediaPermissions(ctx.db, ctx.member.userId);
  if (!perm.canSend && !ctx.enabled.has("content_approval")) {
    await send(ctx, "📤 مجوز ارسال رسانه برای شما فعال نیست.");
    return true;
  }
  const { draftId, created } = await addToDraft(ctx.db, ctx.member.userId, ctx.chatId, msg);
  // Album items arrive one by one; prompt only once per draft.
  if (created) {
    const d = await ownDraft(ctx.db, draftId, ctx.member.userId);
    const view = draftView(d, true, ctx.enabled.has("content_approval"));
    const mid = await send(ctx, view.text, view.keyboard);
    if (mid) await ctx.db.query(`update media_distributions set prompt_message_id = $2 where id = $1`, [draftId, mid]);
  }
  return true;
}

export async function onDraftAction(ctx: Ctx, args: string[]) {
  const draftId = id(args[0]);
  const action = args[1];
  const d = await ownDraft(ctx.db, draftId, ctx.member.userId);
  const p = packId(d.id);
  switch (action) {
    case "r": // refresh
      await answer(ctx);
      return showDraft(ctx, d);
    case "l": {
      const items = await attachableContent(ctx.db, ctx.member.userId, tehranNow(ctx.now).date);
      await answer(ctx);
      return show(ctx, {
        text: "🔗 این فایل‌ها مربوط به کدام محتواست؟",
        keyboard: kb([...items.map((c) => [{ text: `${c.title} — ${dateLabel(c.publish_date)}`.slice(0, 60), callback_data: cb("mc", p, packId(c.id)) }]),
          [{ text: "بدون محتوا", callback_data: cb("mc", p, "n") }], [{ text: "↩️ بازگشت", callback_data: cb("md", p, "r") }]]),
      });
    }
    case "a": {
      if (!ctx.enabled.has("content_approval")) throw new DomainError("ماژول تأیید محتوا فعال نیست.");
      if (!d.content_id) {
        await answer(ctx, "ابتدا فایل‌ها را به محتوا وصل کن.", true);
        return onDraftAction(ctx, [args[0], "l"]);
      }
      await setState(ctx.db, ctx.member.userId, { kind: "version_note", draftId: d.id, contentId: d.content_id });
      await answer(ctx);
      return show(ctx, { text: "✍️ اگر توضیحی برای مدیر داری بنویس و بفرست، یا «بدون توضیح» را بزن.", keyboard: kb([[{ text: "ارسال بدون توضیح", callback_data: cb("mn", p) }], [{ text: "↩️ بازگشت", callback_data: cb("md", p, "r") }]]) });
    }
    case "d": {
      const perm = await mediaPermissions(ctx.db, ctx.member.userId);
      if (!perm.canSend) throw new DomainError("مجوز ارسال رسانه برای شما فعال نیست.");
      if (!ctx.enabled.has("smart_media_distribution")) throw new DomainError("ماژول توزیع رسانه فعال نیست.");
      const rows: InlineButton[][] = [];
      if (perm.canBroadcast) rows.push([{ text: "همه اعضای فعال", callback_data: cb("mt", p, "all") }, { text: "همه ادمین‌ها", callback_data: cb("mt", p, "adm") }]);
      rows.push([{ text: "مدیر مستقیم", callback_data: cb("mt", p, "mgr") }, { text: "مسئول انتشار", callback_data: cb("mt", p, "pub") }]);
      rows.push([{ text: "افراد منتخب", callback_data: cb("mt", p, "sel") }]);
      if (perm.canBroadcast) rows.push([{ text: "عنوان شغلی مشخص", callback_data: cb("mt", p, "jt") }, { text: "گروه تلگرامی مجاز", callback_data: cb("mt", p, "grp") }]);
      rows.push([{ text: "↩️ بازگشت", callback_data: cb("md", p, "r") }]);
      await answer(ctx);
      return show(ctx, { text: "📨 این محتوا برای چه کسانی ارسال شود؟", keyboard: kb(rows) });
    }
    case "x":
      await cancelDraft(ctx.db, d.id, ctx.member.userId);
      await clearState(ctx.db, ctx.member.userId);
      await answer(ctx, "لغو شد");
      return show(ctx, { text: "❌ ارسال لغو شد.", keyboard: kb([[HOME]]) });
    default:
      throw new DomainError("داده نامعتبر است.");
  }
}

export async function onDraftLink(ctx: Ctx, args: string[]) {
  const draftId = id(args[0]);
  const contentId = args[1] === "n" ? null : id(args[1]);
  await linkDraftContent(ctx.db, draftId, ctx.member.userId, contentId);
  await answer(ctx, "ثبت شد");
  await showDraft(ctx, await ownDraft(ctx.db, draftId, ctx.member.userId));
}

async function submitForApproval(ctx: Ctx, draftId: string, contentId: string, note: string | null) {
  const d = await ownDraft(ctx.db, draftId, ctx.member.userId);
  const { versionNo, approvers } = await submitVersion(ctx.db, contentId, ctx.member.userId, d.media.map((m) => m.id), note, ctx.now);
  const [{ id: versionId }] = await ctx.db.query<{ id: string }>(`select id from content_versions where content_id = $1 and version_no = $2`, [contentId, versionNo]);
  await markDraftForApproval(ctx.db, draftId, versionId);
  await clearState(ctx.db, ctx.member.userId);
  const text = `✅ نسخه ${versionNo} برای «${esc(d.content_title ?? "")}» برای تأیید ارسال شد (${approvers.length} تأییدکننده). نتیجه را از همین ربات دریافت می‌کنی.`;
  if (ctx.callback) { await answer(ctx); await show(ctx, { text, keyboard: kb([[HOME]]) }); }
  else await send(ctx, text, kb([[HOME]]));
}

export async function onVersionNoNote(ctx: Ctx, args: string[]) {
  const draftId = id(args[0]);
  const state = await getState(ctx.db, ctx.member.userId);
  const d = await ownDraft(ctx.db, draftId, ctx.member.userId);
  const contentId = state?.kind === "version_note" && state.draftId === draftId ? state.contentId : d.content_id;
  if (!contentId) throw new DomainError("ابتدا فایل‌ها را به محتوا وصل کن.");
  await submitForApproval(ctx, draftId, contentId, null);
}

function toAudience(code: string, extra?: string): Audience {
  switch (code) {
    case "all": return { type: "all" };
    case "adm": return { type: "admins" };
    case "mgr": return { type: "manager" };
    case "pub": return { type: "publisher" };
    case "jt": return { type: "job_title", id: id(extra) };
    case "grp": return { type: "group", id: id(extra) };
    default: throw new DomainError("گیرنده نامعتبر است.");
  }
}

async function preview(ctx: Ctx, d: Draft, audience: Audience) {
  const perm = await mediaPermissions(ctx.db, ctx.member.userId);
  if (needsBroadcast(audience) && !perm.canBroadcast) throw new DomainError("مجوز ارسال گروهی برای شما فعال نیست.");
  const { users, groups } = await resolveMediaAudience(ctx.db, ctx.member.userId, audience, d.content_id);
  const names = [...users.map((u) => u.full_name), ...groups.map((g) => g.title ?? "گروه")];
  if (!names.length) throw new DomainError("گیرنده فعال و متصل به ربات پیدا نشد.");
  await setState(ctx.db, ctx.member.userId, { kind: "media_confirm", draftId: d.id, audience: audience as unknown as Record<string, unknown> });
  await answer(ctx);
  await show(ctx, {
    text: `📨 <b>پیش‌نمایش ارسال</b>\n${d.media.length} فایل برای ${names.length} گیرنده:\n${names.slice(0, 20).map(esc).join("، ")}${names.length > 20 ? " و …" : ""}\n\nارسال شود؟`,
    keyboard: kb([[{ text: "✅ ارسال", callback_data: cb("mo", packId(d.id)) }, { text: "❌ انصراف", callback_data: cb("md", packId(d.id), "d") }]]),
  });
}

export async function onAudience(ctx: Ctx, args: string[]) {
  const d = await ownDraft(ctx.db, id(args[0]), ctx.member.userId);
  const p = packId(d.id);
  const code = args[1];
  if (code === "jt") {
    const titles = await ctx.db.query<{ id: string; title: string }>(`select id, title from job_titles where deleted_at is null and is_active order by sort_order, title limit 12`);
    await answer(ctx);
    return show(ctx, { text: "عنوان شغلی را انتخاب کن:", keyboard: kb([...titles.map((t) => [{ text: t.title, callback_data: cb("mj", p, packId(t.id)) }]), [{ text: "↩️ بازگشت", callback_data: cb("md", p, "d") }]]) });
  }
  if (code === "grp") {
    const groups = await ctx.db.query<{ id: string; title: string | null }>(`select id, title from telegram_groups where is_active order by title`);
    await answer(ctx);
    return show(ctx, { text: groups.length ? "گروه را انتخاب کن:" : "گروه مجازی ثبت نشده است. ادمین باید ربات را به گروه اضافه و در پنل فعال کند.",
      keyboard: kb([...groups.map((g) => [{ text: g.title ?? "گروه", callback_data: cb("mg", p, packId(g.id)) }]), [{ text: "↩️ بازگشت", callback_data: cb("md", p, "d") }]]) });
  }
  if (code === "sel") {
    await setState(ctx.db, ctx.member.userId, { kind: "media_select", draftId: d.id, ids: [] });
    return showPeople(ctx, d, []);
  }
  return preview(ctx, d, toAudience(code));
}

async function showPeople(ctx: Ctx, d: Draft, picked: string[]) {
  const { users } = await resolveMediaAudience(ctx.db, ctx.member.userId, { type: "all" }, d.content_id);
  const p = packId(d.id);
  await answer(ctx);
  await show(ctx, {
    text: "افراد را انتخاب کن و سپس «ادامه» را بزن:",
    keyboard: kb([...users.slice(0, 30).map((u) => [{ text: `${picked.includes(u.id) ? "☑️" : "▫️"} ${u.full_name}`, callback_data: cb("mu", p, packId(u.id)) }]),
      [{ text: "➡️ ادامه", callback_data: cb("ms", p) }, { text: "↩️ بازگشت", callback_data: cb("md", p, "d") }]]),
  });
}

export async function onPickJobTitle(ctx: Ctx, args: string[]) {
  const d = await ownDraft(ctx.db, id(args[0]), ctx.member.userId);
  return preview(ctx, d, toAudience("jt", args[1]));
}

export async function onPickGroup(ctx: Ctx, args: string[]) {
  const d = await ownDraft(ctx.db, id(args[0]), ctx.member.userId);
  return preview(ctx, d, toAudience("grp", args[1]));
}

export async function onTogglePerson(ctx: Ctx, args: string[]) {
  const d = await ownDraft(ctx.db, id(args[0]), ctx.member.userId);
  const userId = id(args[1]);
  const state = await getState(ctx.db, ctx.member.userId);
  const ids = new Set(state?.kind === "media_select" && state.draftId === d.id ? state.ids : []);
  if (ids.has(userId)) ids.delete(userId); else ids.add(userId);
  await setState(ctx.db, ctx.member.userId, { kind: "media_select", draftId: d.id, ids: [...ids] });
  await showPeople(ctx, d, [...ids]);
}

export async function onPeopleDone(ctx: Ctx, args: string[]) {
  const d = await ownDraft(ctx.db, id(args[0]), ctx.member.userId);
  const state = await getState(ctx.db, ctx.member.userId);
  const ids = state?.kind === "media_select" && state.draftId === d.id ? state.ids : [];
  if (!ids.length) throw new DomainError("دست‌کم یک نفر را انتخاب کن.");
  return preview(ctx, d, { type: "users", ids });
}

export async function onConfirmDistribution(ctx: Ctx, args: string[]) {
  const draftId = id(args[0]);
  const state = await getState(ctx.db, ctx.member.userId);
  if (state?.kind !== "media_confirm" || state.draftId !== draftId) { await answer(ctx, "این پیش‌نمایش دیگر معتبر نیست.", true); return; }
  const { recipients } = await confirmDistribution(ctx.db, draftId, ctx.member.userId, state.audience as unknown as Audience, ctx.now);
  await clearState(ctx.db, ctx.member.userId);
  await answer(ctx, "در صف ارسال قرار گرفت");
  await show(ctx, { text: `✅ ارسال برای ${recipients} گیرنده در صف قرار گرفت. وضعیت هر گیرنده در پنل ثبت می‌شود.`, keyboard: kb([[HOME]]) });
}

export async function onAcknowledge(ctx: Ctx, args: string[]) {
  const ok = await acknowledge(ctx.db, id(args[0]), ctx.member.userId);
  await answer(ctx, ok ? "👁 مشاهده ثبت شد" : "این مورد برای شما نیست.", !ok);
  if (ok && ctx.message) {
    await ctx.tg.call("editMessageReplyMarkup", { chat_id: ctx.chatId, message_id: ctx.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  }
}

// --------------------------------------------------------------- approval
export function approvalCard(v: VersionInfo, scoringOn: boolean): { text: string; keyboard: InlineKeyboard } {
  const p = packId(v.id);
  return {
    text: `🎬 <b>محتوای جدید آماده بررسی است.</b>\n\nعنوان: ${esc(v.title)}\nتولیدکننده: ${esc(v.submitter)}\nزمان انتشار: ${dateLabel(v.publish_date)}${v.publish_time ? ` ساعت ${v.publish_time}` : ""}\nنسخه: ${v.version_no}\nپلتفرم: ${esc(v.platforms.join("، ") || "—")}${v.note ? `\n\n📝 ${esc(v.note)}` : ""}${v.media.length ? `\n\n📎 ${v.media.length} فایل (بالای همین پیام)` : ""}`,
    keyboard: kb([
      [{ text: "✅ تأیید نهایی انتشار", callback_data: cb("ad", p, "a") }],
      [{ text: "✏️ درخواست اصلاح", callback_data: cb("ad", p, "c") }, { text: "❌ رد محتوا", callback_data: cb("ad", p, "r") }],
      [...(scoringOn ? [{ text: "⭐ امتیازدهی", callback_data: cb("ad", p, "s") }] : []), { text: "⏳ بعداً بررسی می‌کنم", callback_data: cb("ad", p, "l") }],
      [{ text: "💬 ثبت نظر", callback_data: cb("ad", p, "m") }],
    ]),
  };
}

/** Copies the version's media to a chat (one call per album), then sends the card. */
export async function sendApprovalCard(tg: TelegramClient, chatId: number, v: VersionInfo, scoringOn: boolean): Promise<number | null> {
  const bySource = new Map<number, number[]>();
  for (const m of v.media) bySource.set(m.chat_id, [...(bySource.get(m.chat_id) ?? []), m.message_id]);
  for (const [from, ids] of bySource) {
    if (ids.length === 1) await tg.call("copyMessage", { chat_id: chatId, from_chat_id: from, message_id: ids[0] });
    else await tg.call("copyMessages", { chat_id: chatId, from_chat_id: from, message_ids: [...ids].sort((a, b) => a - b) });
  }
  const card = approvalCard(v, scoringOn);
  const r = await tg.call<{ message_id: number }>("sendMessage", { chat_id: chatId, text: card.text, parse_mode: "HTML", reply_markup: card.keyboard });
  return r?.message_id ?? null;
}

export async function onApprovalList(ctx: Ctx) {
  const items = await pendingApprovals(ctx.db, ctx.member.userId, tehranNow(ctx.now).date);
  await answer(ctx);
  await show(ctx, {
    text: items.length ? `✅ <b>محتواهای منتظر تأیید</b> (${items.length})\n\n${items.map((i) => `${i.urgent ? "🔥" : "•"} ${esc(i.title)} — نسخه ${i.version_no} — ${esc(i.submitter)}`).join("\n")}` : "✅ محتوایی منتظر تأیید شما نیست. 👌",
    keyboard: kb([...items.slice(0, 12).map((i) => [{ text: `${i.urgent ? "🔥 " : ""}${i.title} (ن${i.version_no})`.slice(0, 60), callback_data: cb("av", packId(i.version_id)) }]), [HOME]]),
  });
}

export async function onApprovalUrgent(ctx: Ctx) {
  const items = (await pendingApprovals(ctx.db, ctx.member.userId, tehranNow(ctx.now).date)).filter((i) => i.urgent);
  await answer(ctx);
  await show(ctx, {
    text: items.length ? `🔥 <b>موارد فوری</b> (انتشار امروز یا فردا)\n\n${items.map((i) => `• ${esc(i.title)} — ${dateLabel(i.publish_date)}`).join("\n")}` : "مورد فوری‌ای نیست.",
    keyboard: kb([...items.slice(0, 12).map((i) => [{ text: i.title.slice(0, 60), callback_data: cb("av", packId(i.version_id)) }]), [HOME]]),
  });
}

export async function onApprovalOpen(ctx: Ctx, args: string[]) {
  const v = await getVersion(ctx.db, id(args[0]));
  if (!v) throw new DomainError("نسخه پیدا نشد.");
  if (v.request_status !== "open") { await answer(ctx, "برای این نسخه قبلاً تصمیم ثبت شده است.", true); return; }
  await answer(ctx);
  await sendApprovalCard(ctx.tg, ctx.chatId, v, ctx.enabled.has("quality_scoring"));
}

export async function onApprovalDecision(ctx: Ctx, args: string[]) {
  const versionId = id(args[0]);
  const v = await getVersion(ctx.db, versionId);
  if (!v) throw new DomainError("نسخه پیدا نشد.");
  const p = packId(versionId);
  switch (args[1]) {
    case "a":
      await decide(ctx.db, versionId, ctx.member.userId, "approved", null, ctx.now);
      await answer(ctx, "✅ تأیید شد");
      return show(ctx, { text: `✅ «${esc(v.title)}» (نسخه ${v.version_no}) تأیید نهایی شد. مسئول انتشار مطلع شد.`, keyboard: kb([[{ text: "✅ موارد دیگر", callback_data: "a_approval" }, HOME]]) });
    case "c":
    case "r":
    case "m":
      await setState(ctx.db, ctx.member.userId, { kind: "approval_comment", contentId: v.content_id, versionId, decision: args[1] });
      await answer(ctx);
      return show(ctx, {
        text: args[1] === "c" ? "✏️ اصلاحات لازم را بنویس و بفرست." : args[1] === "r" ? "❌ دلیل رد را بنویس و بفرست (اختیاری)." : "💬 نظرت را بنویس و بفرست.",
        keyboard: kb([args[1] === "r" ? [{ text: "رد بدون توضیح", callback_data: cb("an", p) }] : [], [{ text: "↩️ انصراف", callback_data: cb("av", p) }]]),
      });
    case "l":
      await snooze(ctx.db, versionId, ctx.member.userId, 120, ctx.now);
      return answer(ctx, "⏳ دو ساعت دیگر یادآوری می‌شود.");
    case "s":
      if (!ctx.enabled.has("quality_scoring")) throw new DomainError("ماژول امتیاز کیفیت فعال نیست.");
      await answer(ctx);
      return show(ctx, {
        text: `⭐ امتیاز «${esc(v.title)}» (نسخه ${v.version_no}) از ۱ تا ۱۰:`,
        keyboard: kb([[1, 2, 3, 4, 5].map((n) => ({ text: String(n), callback_data: cb("aq", p, n) })), [6, 7, 8, 9, 10].map((n) => ({ text: String(n), callback_data: cb("aq", p, n) })), [{ text: "↩️ بازگشت", callback_data: cb("av", p) }]]),
      });
    default:
      throw new DomainError("داده نامعتبر است.");
  }
}

export async function onRejectNoComment(ctx: Ctx, args: string[]) {
  const versionId = id(args[0]);
  await decide(ctx.db, versionId, ctx.member.userId, "rejected", null, ctx.now);
  await clearState(ctx.db, ctx.member.userId);
  await answer(ctx, "❌ رد شد");
  await show(ctx, { text: "❌ محتوا رد شد و تولیدکننده مطلع شد.", keyboard: kb([[{ text: "✅ موارد دیگر", callback_data: "a_approval" }, HOME]]) });
}

export async function onScore(ctx: Ctx, args: string[]) {
  const v = await getVersion(ctx.db, id(args[0]));
  if (!v) throw new DomainError("نسخه پیدا نشد.");
  const n = Number(args[1]);
  const score = await scoreContent(ctx.db, v.content_id, v.id, ctx.member.userId, { overall: n }, null);
  await answer(ctx, `⭐ امتیاز ${score} ثبت شد`);
  await show(ctx, approvalCard(v, true));
}

export async function onApprovalComment(ctx: Ctx, state: BotState | null, msg: TgMessage): Promise<boolean> {
  if (state?.kind !== "approval_comment" || !msg.text) return false;
  const text = msg.text.trim().slice(0, 2000);
  if (state.decision === "m") await addComment(ctx.db, state.versionId, ctx.member.userId, text);
  else await decide(ctx.db, state.versionId, ctx.member.userId, state.decision === "c" ? "changes_requested" : "rejected", text, ctx.now);
  await clearState(ctx.db, ctx.member.userId);
  await send(ctx, state.decision === "m" ? "💬 نظر ثبت و برای تولیدکننده ارسال شد." : state.decision === "c" ? "✏️ درخواست اصلاح برای تولیدکننده ارسال شد." : "❌ محتوا رد شد و تولیدکننده مطلع شد.",
    kb([[{ text: "✅ موارد دیگر", callback_data: "a_approval" }, HOME]]));
  return true;
}

export async function onRemindLater(ctx: Ctx) {
  const items = await pendingApprovals(ctx.db, ctx.member.userId);
  for (const i of items) await snooze(ctx.db, i.version_id, ctx.member.userId, 60, ctx.now);
  await answer(ctx, "⏳ یک ساعت دیگر دوباره یادآوری می‌شود.");
}
