import { tehranNow } from "../../dates";
import { DomainError } from "../../errors";
import { canReport, linkRequired, publicationSlots, PUB_REASONS, PUB_STATUSES, recordOffCalendar, recordPublication, setPostUrl } from "../../repo/publication";
import { answer, send, show, type Ctx } from "../context";
import { cb, packId, unpackId } from "../ids";
import { clearState, setState, type BotState } from "../session";
import { escapeHtml as esc } from "../texts";
import { pubListView, pubReasonView, pubSlotView } from "../views";

const HOME = { text: "🏠 منوی اصلی", callback_data: "menu" };
const actor = (ctx: Ctx) => ({ userId: ctx.member.userId, isAdmin: ctx.member.role === "ADMIN" });

function decodeSlot(key: string): { contentId: string; platformId: string } {
  const contentId = unpackId(key.slice(0, 22));
  const platformId = unpackId(key.slice(22, 44));
  if (!contentId || !platformId || key.length !== 44) throw new DomainError("داده نامعتبر است.");
  return { contentId, platformId };
}

async function slot(ctx: Ctx, key: string) {
  const { contentId, platformId } = decodeSlot(key);
  if (!(await canReport(ctx.db, ctx.member.userId, contentId, platformId))) throw new DomainError("ثبت وضعیت انتشار این مورد بر عهده شما نیست.");
  const [c] = await ctx.db.query<{ publish_date: string }>(`select publish_date::text as publish_date from content_items where id = $1`, [contentId]);
  const s = (await publicationSlots(ctx.db, c.publish_date, c.publish_date)).find((x) => x.content_id === contentId && x.platform_id === platformId);
  if (!s) throw new DomainError("این انتشار دیگر در برنامه نیست.");
  return s;
}

export async function onPubList(ctx: Ctx) {
  await clearState(ctx.db, ctx.member.userId);
  await answer(ctx);
  await show(ctx, await pubListView(ctx.db, ctx.member.userId, ctx.now, ctx.member.role === "ADMIN"));
}

export async function onPubSlot(ctx: Ctx, key: string) {
  const s = await slot(ctx, key);
  await answer(ctx);
  await show(ctx, pubSlotView(s));
}

export async function onPubStatus(ctx: Ctx, key: string, idx: number) {
  const s = await slot(ctx, key);
  const status = PUB_STATUSES[idx];
  if (!status) throw new DomainError("وضعیت نامعتبر است.");
  if (status.value === "not_published") {
    await answer(ctx);
    await show(ctx, pubReasonView(s.content_id, s.platform_id));
    return;
  }
  await recordPublication(ctx.db, { contentId: s.content_id, platformId: s.platform_id, status: status.value }, actor(ctx));
  if (status.value === "published" || status.value === "published_late") {
    const required = await linkRequired(ctx.db);
    await setState(ctx.db, ctx.member.userId, { kind: "pub_url", contentId: s.content_id, platformId: s.platform_id });
    await answer(ctx, `${status.emoji} ثبت شد`);
    await show(ctx, {
      text: `${status.emoji} ${esc(s.platform)} — ${esc(s.title)}\n\n🔗 لینک پست را بفرست${required ? " (الزامی)" : ""}.`,
      keyboard: { inline_keyboard: required ? [[{ text: "↩️ فهرست انتشار", callback_data: "pub" }]] : [[{ text: "⏭ بدون لینک", callback_data: "pub" }]] },
    });
    return;
  }
  await answer(ctx, `${status.emoji} ثبت شد`);
  await show(ctx, await pubListView(ctx.db, ctx.member.userId, ctx.now, ctx.member.role === "ADMIN"));
}

export async function onPubReason(ctx: Ctx, key: string, idx: number) {
  const s = await slot(ctx, key);
  const reason = PUB_REASONS[idx];
  if (!reason) throw new DomainError("دلیل نامعتبر است.");
  if (reason.value === "other") {
    await setState(ctx.db, ctx.member.userId, { kind: "pub_reason_text", contentId: s.content_id, platformId: s.platform_id });
    await answer(ctx);
    await show(ctx, { text: "✍️ دلیل را کوتاه بنویس و بفرست.", keyboard: { inline_keyboard: [[{ text: "↩️ بازگشت", callback_data: cb("pv", key) }]] } });
    return;
  }
  await recordPublication(ctx.db, { contentId: s.content_id, platformId: s.platform_id, status: "not_published", reason: reason.value }, actor(ctx));
  await answer(ctx, "❌ ثبت شد");
  await show(ctx, await pubListView(ctx.db, ctx.member.userId, ctx.now, ctx.member.role === "ADMIN"));
}

export async function onOffCalendarStart(ctx: Ctx, packedPlatform?: string) {
  if (!packedPlatform) {
    const platforms = await ctx.db.query<{ id: string; name: string }>(`select id, name from platforms where deleted_at is null and is_active order by sort_order`);
    await answer(ctx);
    await show(ctx, { text: "➕ <b>انتشار خارج از تقویم</b>\n\nدر کدام پلتفرم منتشر شد؟", keyboard: { inline_keyboard: [...platforms.map((p) => [{ text: p.name, callback_data: cb("pp", packId(p.id)) }]), [HOME]] } });
    return;
  }
  const platformId = unpackId(packedPlatform);
  if (!platformId) throw new DomainError("پلتفرم نامعتبر است.");
  await setState(ctx.db, ctx.member.userId, { kind: "offcal_title", platformId });
  await answer(ctx);
  await show(ctx, { text: "✍️ عنوان محتوای منتشرشده را بفرست.", keyboard: { inline_keyboard: [[{ text: "انصراف", callback_data: "pub" }]] } });
}

/** Text input for publication flows. Returns false when the state is not a publication one. */
export async function onPubInput(ctx: Ctx, state: BotState, text: string): Promise<boolean> {
  const today = tehranNow(ctx.now).date;
  const back = { inline_keyboard: [[{ text: "📢 فهرست انتشار", callback_data: "pub" }, HOME]] };
  switch (state.kind) {
    case "pub_url":
      await setPostUrl(ctx.db, state.contentId, state.platformId, text, actor(ctx));
      await clearState(ctx.db, ctx.member.userId);
      await send(ctx, "🔗 لینک ثبت شد.", back);
      return true;
    case "pub_reason_text":
      await recordPublication(ctx.db, { contentId: state.contentId, platformId: state.platformId, status: "not_published", reason: "other", reasonText: text }, actor(ctx));
      await clearState(ctx.db, ctx.member.userId);
      await send(ctx, "❌ ثبت شد.", back);
      return true;
    case "offcal_title":
      if (text.length < 2 || text.length > 200) { await send(ctx, "عنوان باید بین ۲ تا ۲۰۰ کاراکتر باشد."); return true; }
      await setState(ctx.db, ctx.member.userId, { kind: "offcal_url", platformId: state.platformId, title: text });
      await send(ctx, "🔗 لینک پست را بفرست.", { inline_keyboard: [[{ text: "⏭ بدون لینک", callback_data: "pk" }]] });
      return true;
    case "offcal_url":
      await recordOffCalendar(ctx.db, { platformId: state.platformId, title: state.title, date: today, postUrl: text }, actor(ctx));
      await clearState(ctx.db, ctx.member.userId);
      await send(ctx, "✅ انتشار خارج از تقویم ثبت شد.", back);
      return true;
    default:
      return false;
  }
}

/** "pk": finish an off-calendar record without a link. */
export async function onOffCalendarNoLink(ctx: Ctx, state: BotState | null) {
  if (state?.kind !== "offcal_url") { await answer(ctx, "این مرحله دیگر فعال نیست."); return; }
  await recordOffCalendar(ctx.db, { platformId: state.platformId, title: state.title, date: tehranNow(ctx.now).date, postUrl: null }, actor(ctx));
  await clearState(ctx.db, ctx.member.userId);
  await answer(ctx, "✅ ثبت شد");
  await show(ctx, await pubListView(ctx.db, ctx.member.userId, ctx.now, ctx.member.role === "ADMIN"));
}
