import { tehranNow } from "../../dates";
import { DomainError } from "../../errors";
import { getTask, BLOCKER_CATEGORIES, listTasks, reportBlocker, requestTimeChange, setTaskStatus } from "../../repo/tasks";
import { answer, send, show, type Ctx } from "../context";
import { cb, packId, unpackId } from "../ids";
import { clearState, setState, type BotState } from "../session";
import { escapeHtml as esc } from "../texts";
import { dayView, TASK_ACTIONS, taskListView, taskView } from "../views";

const HOME = { text: "🏠 منوی اصلی", callback_data: "menu" };

export async function onDay(ctx: Ctx, offset: number) {
  await answer(ctx);
  await show(ctx, await dayView(ctx.db, ctx.member.userId, Math.max(0, Math.min(2, offset)), ctx.now));
}

// ------------------------------------------------------------------ tasks
async function ownTask(ctx: Ctx, packed: string) {
  const id = unpackId(packed);
  const t = id ? await getTask(ctx.db, id, ctx.now) : null;
  if (!t || (t.assignee_id !== ctx.member.userId && !t.collaborator_ids.includes(ctx.member.userId))) {
    throw new DomainError("این وظیفه به شما اختصاص ندارد.");
  }
  return t;
}

export async function onTasks(ctx: Ctx) {
  await answer(ctx);
  await show(ctx, await taskListView(ctx.db, ctx.member.userId, ctx.now));
}

export async function onTask(ctx: Ctx, packed: string) {
  const t = await ownTask(ctx, packed);
  await answer(ctx);
  await show(ctx, taskView(t));
}

export async function onTaskStatus(ctx: Ctx, packed: string, code: string) {
  const t = await ownTask(ctx, packed);
  const action = TASK_ACTIONS.find((a) => a.code === code);
  if (!action) throw new DomainError("وضعیت نامعتبر است.");
  const updated = await setTaskStatus(ctx.db, t.id, action.status, { userId: ctx.member.userId, isAdmin: false });
  await answer(ctx, `ثبت شد: ${action.label}`);
  await show(ctx, taskView(updated));
}

export async function onTaskProgress(ctx: Ctx, packed: string, p: number) {
  const t = await ownTask(ctx, packed);
  if (![25, 50, 75].includes(p)) throw new DomainError("درصد نامعتبر است.");
  const updated = await setTaskStatus(ctx.db, t.id, t.status === "todo" ? "in_progress" : t.status, { userId: ctx.member.userId, isAdmin: false }, { progress: p });
  await answer(ctx, `پیشرفت ${p}٪ ثبت شد`);
  await show(ctx, taskView(updated));
}

// --------------------------------------------------------------- blockers
export async function onBlockerStart(ctx: Ctx) {
  const tasks = await listTasks(ctx.db, { assigneeId: ctx.member.userId, status: "open", includeTemplates: false, limit: 8 }, ctx.now);
  await answer(ctx);
  await show(ctx, {
    text: "⚠️ <b>اعلام مانع</b>\n\nمانع مربوط به کدام کار است؟",
    keyboard: { inline_keyboard: [
      ...tasks.map((t) => [{ text: t.title.slice(0, 50), callback_data: cb("bt", packId(t.id)) }]),
      [{ text: "مورد عمومی", callback_data: cb("bt", "g") }], [HOME],
    ] },
  });
}

export async function onBlockerTask(ctx: Ctx, target: string) {
  if (target !== "g") await ownTask(ctx, target);
  await answer(ctx);
  await show(ctx, {
    text: "⚠️ نوع مانع را انتخاب کن:",
    keyboard: { inline_keyboard: [...BLOCKER_CATEGORIES.map((c, i) => [{ text: c.label, callback_data: cb("bc", target, i) }]), [HOME]] },
  });
}

export async function onBlockerCategory(ctx: Ctx, target: string, idx: number) {
  const cat = BLOCKER_CATEGORIES[idx];
  if (!cat) throw new DomainError("دسته نامعتبر است.");
  const taskId = target === "g" ? null : (await ownTask(ctx, target)).id;
  await setState(ctx.db, ctx.member.userId, { kind: "blocker_text", category: cat.value, taskId });
  await answer(ctx);
  await show(ctx, {
    text: `⚠️ ${cat.label}\n\nتوضیح کوتاهی بنویس و بفرست تا برای مدیر ارسال شود.`,
    keyboard: { inline_keyboard: [[{ text: "ارسال بدون توضیح", callback_data: "bn" }], [{ text: "انصراف", callback_data: "menu" }]] },
  });
}

export async function submitBlocker(ctx: Ctx, state: Extract<BotState, { kind: "blocker_text" }>, description: string | null) {
  await reportBlocker(ctx.db, { userId: ctx.member.userId, category: state.category, taskId: state.taskId, description, source: "bot" });
  await clearState(ctx.db, ctx.member.userId);
  const text = "✅ مانع ثبت شد و برای مدیر ارسال شد.";
  if (ctx.callback) { await answer(ctx); await show(ctx, { text, keyboard: { inline_keyboard: [[HOME]] } }); }
  else await send(ctx, text, { inline_keyboard: [[HOME]] });
}

// --------------------------------------------------------- time requests
export async function onTimeRequestStart(ctx: Ctx, target?: string) {
  if (!target) {
    const tasks = await listTasks(ctx.db, { assigneeId: ctx.member.userId, status: "open", includeTemplates: false, limit: 8 }, ctx.now);
    await answer(ctx);
    await show(ctx, {
      text: "🕒 <b>درخواست تغییر زمان</b>\n\nبرای کدام کار؟",
      keyboard: { inline_keyboard: [...tasks.map((t) => [{ text: t.title.slice(0, 50), callback_data: cb("tr", packId(t.id)) }]), [{ text: "برنامه امروز (عمومی)", callback_data: cb("tr", "g") }], [HOME]] },
    });
    return;
  }
  const taskId = target === "g" ? null : (await ownTask(ctx, target)).id;
  await setState(ctx.db, ctx.member.userId, { kind: "time_reason", taskId });
  await answer(ctx);
  await show(ctx, { text: "🕒 دلیل و زمان پیشنهادی را در یک پیام بنویس و بفرست.", keyboard: { inline_keyboard: [[{ text: "انصراف", callback_data: "menu" }]] } });
}

export async function submitTimeRequest(ctx: Ctx, state: Extract<BotState, { kind: "time_reason" }>, reason: string) {
  await requestTimeChange(ctx.db, { userId: ctx.member.userId, taskId: state.taskId, requestedDeadline: null, reason });
  await clearState(ctx.db, ctx.member.userId);
  await send(ctx, "✅ درخواست شما برای مدیر ارسال شد و نتیجه را از همین ربات دریافت می‌کنی.", { inline_keyboard: [[HOME]] });
}

// ----------------------------------------------------------------- warm-up
export async function onWarmup(ctx: Ctx, action: "ack" | "start") {
  const date = tehranNow(ctx.now).date;
  const rows = await ctx.db.query(
    `update warmup_deliveries set acknowledged_at = coalesce(acknowledged_at, now()),
            started_at = case when $3 then coalesce(started_at, now()) else started_at end
      where user_id = $1 and warmup_date = $2::date returning id`, [ctx.member.userId, date, action === "start"]);
  if (!rows.length) {
    await answer(ctx, "پیام صبحگاهی امروز برای شما ثبت نشده است.", true);
    return;
  }
  await answer(ctx, action === "start" ? "▶️ شروع فعالیت ثبت شد. روز خوبی داشته باشی!" : "✅ مشاهده برنامه ثبت شد.");
}

export { esc };
