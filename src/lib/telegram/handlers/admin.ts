import { DomainError } from "../../errors";
import { broadcast, resolveAudience, type Audience } from "../../repo/notifications";
import { answer, send, show, type Ctx } from "../context";
import { cb, packId, unpackId } from "../ids";
import { clearState, setState, type BotState } from "../session";
import { escapeHtml as esc } from "../texts";
import { adminCalendarView, adminTodayView, followupView } from "../views";

const HOME = { text: "🏠 منوی اصلی", callback_data: "menu" };

export async function onAdminToday(ctx: Ctx) {
  await answer(ctx);
  await show(ctx, await adminTodayView(ctx.db, ctx.now));
}

export async function onAdminCalendar(ctx: Ctx, offset: number) {
  await answer(ctx);
  await show(ctx, await adminCalendarView(ctx.db, Math.max(0, Math.min(2, offset)), ctx.now));
}

export async function onFollowups(ctx: Ctx) {
  await answer(ctx);
  await show(ctx, await followupView(ctx.db, ctx.now, ctx.panelUrl));
}

function toAudience(a: { type: string; id?: string }): Audience {
  if (a.type === "all") return { type: "all_members" };
  if (a.type === "adm") return { type: "all_admins" };
  if (a.type === "j" && a.id) return { type: "job_title", id: a.id };
  throw new DomainError("گیرنده نامعتبر است.");
}

export async function onBroadcastStart(ctx: Ctx) {
  const titles = await ctx.db.query<{ id: string; title: string }>(`select id, title from job_titles where deleted_at is null and is_active order by sort_order, title limit 12`);
  await clearState(ctx.db, ctx.member.userId);
  await answer(ctx);
  await show(ctx, {
    text: "📢 <b>ارسال پیام</b>\n\nپیام برای چه کسانی ارسال شود؟",
    keyboard: { inline_keyboard: [
      [{ text: "همه اعضای فعال", callback_data: cb("ab", "all") }, { text: "همه ادمین‌ها", callback_data: cb("ab", "adm") }],
      ...titles.map((t) => [{ text: `عنوان شغلی: ${t.title}`.slice(0, 60), callback_data: cb("ab", "j", packId(t.id)) }]),
      [HOME],
    ] },
  });
}

export async function onBroadcastAudience(ctx: Ctx, type: string, packed?: string) {
  const audience = type === "j" ? { type, id: unpackId(packed ?? "") ?? undefined } : { type };
  const recipients = await resolveAudience(ctx.db, toAudience(audience));
  if (!recipients.length) throw new DomainError("گیرنده فعال و متصل به ربات پیدا نشد.");
  await setState(ctx.db, ctx.member.userId, { kind: "broadcast_text", audience });
  await answer(ctx);
  await show(ctx, { text: `📢 ${recipients.length} گیرنده.\n\n✍️ متن پیام را بفرست.`, keyboard: { inline_keyboard: [[{ text: "انصراف", callback_data: "menu" }]] } });
}

export async function onBroadcastText(ctx: Ctx, state: Extract<BotState, { kind: "broadcast_text" }>, text: string) {
  if (text.length > 3500) { await send(ctx, "متن حداکثر ۳۵۰۰ کاراکتر است."); return; }
  const recipients = await resolveAudience(ctx.db, toAudience(state.audience));
  await setState(ctx.db, ctx.member.userId, { kind: "broadcast_confirm", audience: state.audience, text });
  const names = recipients.slice(0, 15).map((r) => esc(r.full_name)).join("، ") + (recipients.length > 15 ? " و …" : "");
  await send(ctx, `<b>پیش‌نمایش</b>\n\n📢 ${esc(text)}\n\n<b>گیرندگان (${recipients.length}):</b> ${names}\n\nارسال شود؟`, {
    inline_keyboard: [[{ text: "✅ ارسال", callback_data: "abc" }, { text: "❌ انصراف", callback_data: "abx" }]],
  });
}

export async function onBroadcastConfirm(ctx: Ctx, state: BotState | null, confirm: boolean) {
  if (state?.kind !== "broadcast_confirm") { await answer(ctx, "این پیام دیگر فعال نیست."); return; }
  await clearState(ctx.db, ctx.member.userId);
  if (!confirm) {
    await answer(ctx, "لغو شد");
    await show(ctx, { text: "ارسال لغو شد.", keyboard: { inline_keyboard: [[HOME]] } });
    return;
  }
  const n = await broadcast(ctx.db, toAudience(state.audience), state.text, ctx.member.userId);
  await answer(ctx, "در صف ارسال قرار گرفت");
  await show(ctx, { text: `✅ پیام برای ${n} نفر در صف ارسال قرار گرفت. وضعیت هر گیرنده در مرکز پیام‌های پنل دیده می‌شود.`, keyboard: { inline_keyboard: [[HOME]] } });
}
