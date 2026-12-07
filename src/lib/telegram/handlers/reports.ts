import { tehranNow } from "../../dates";
import { DomainError } from "../../errors";
import { choiceAnswer, MEDIA_TYPES, optionsFor, OTHER, parseTypedAnswer, type Question } from "../../reports/engine";
import { answerQuestion, currentQuestion, ensureReport, getReport, openReportsFor, responsesOf, saveDraftAnswer, templatesForMember, type ReportSession } from "../../repo/reports";
import { getTask, setTaskStatus } from "../../repo/tasks";
import { answer, send, show, type Ctx } from "../context";
import { unpackId } from "../ids";
import { clearState, getState, setState, type BotState } from "../session";
import type { TgMessage } from "../types";
import { questionView, reportListView } from "../views";

const HOME = { text: "🏠 منوی اصلی", callback_data: "menu" };

/** Shows a question and sets what the bot waits for next. Used by the bot and the scheduler. */
export async function presentQuestion(ctx: Ctx, report: ReportSession, q: Question, opts: { intro?: string; edit: boolean; picked?: string[] }) {
  const view = await questionView(ctx.db, report, q, opts.intro, ctx.now, opts.picked);
  if (["text", "number", "url"].includes(q.type)) await setState(ctx.db, ctx.member.userId, { kind: "report_text", reportId: report.id, qkey: q.key });
  else if (MEDIA_TYPES.includes(q.type)) await setState(ctx.db, ctx.member.userId, { kind: "report_media", reportId: report.id, qkey: q.key, media: q.type });
  else if (q.type === "multi") await setState(ctx.db, ctx.member.userId, { kind: "report_multi", reportId: report.id, qkey: q.key, picked: opts.picked ?? [] });
  else await clearState(ctx.db, ctx.member.userId);
  if (opts.edit) await show(ctx, view);
  else await send(ctx, view.text, view.keyboard);
}

async function ownReport(ctx: Ctx, packed: string): Promise<ReportSession> {
  const id = unpackId(packed);
  const r = id ? await getReport(ctx.db, id) : null;
  if (!r || r.user_id !== ctx.member.userId) throw new DomainError("این گزارش متعلق به شما نیست.");
  return r;
}

/** Menu: lists today's reports; creates today's applicable reports so they can be filed early. */
export async function onReportMenu(ctx: Ctx) {
  const today = tehranNow(ctx.now).date;
  for (const t of await templatesForMember(ctx.db, ctx.member.userId, today)) {
    if (t.kind === "midday") continue; // the midday check is a scheduled prompt only
    await ensureReport(ctx.db, t.id, ctx.member.userId, today, ctx.now);
  }
  await answer(ctx);
  await show(ctx, await reportListView(await openReportsFor(ctx.db, ctx.member.userId, today)));
}

export async function onReportStart(ctx: Ctx, packed: string) {
  const report = await ownReport(ctx, packed);
  const q = await currentQuestion(ctx.db, report.id);
  await answer(ctx);
  if (!q) {
    await show(ctx, { text: "✅ این گزارش قبلاً ثبت شده است.", keyboard: { inline_keyboard: [[HOME]] } });
    return;
  }
  await presentQuestion(ctx, (await getReport(ctx.db, report.id))!, q, { edit: true });
}

async function advance(ctx: Ctx, report: ReportSession, q: Question, value: unknown, edit: boolean) {
  const { next } = await answerQuestion(ctx.db, report.id, ctx.member.userId, q.key, value);
  await answer(ctx);
  if (next) {
    await presentQuestion(ctx, (await getReport(ctx.db, report.id))!, next, { edit });
    return;
  }
  await clearState(ctx.db, ctx.member.userId);
  const done = { text: `✅ <b>${report.title}</b> ثبت شد. ممنون!`, keyboard: { inline_keyboard: [[HOME]] } };
  if (edit) await show(ctx, done);
  else await send(ctx, done.text, done.keyboard);
}

/** rq:<report>:<sort>:<choice> — choice is an option index, o (other), s (skip), m (submit multi), next (task review). */
export async function onReportAnswer(ctx: Ctx, packed: string, sort: number, choice: string) {
  const report = await ownReport(ctx, packed);
  const q = await currentQuestion(ctx.db, report.id);
  if (!q || q.sort_order !== sort) {
    await answer(ctx, "این سؤال قبلاً پاسخ داده شده است.");
    if (q) await presentQuestion(ctx, report, q, { edit: true });
    return;
  }
  if (choice === "s") {
    if (q.required) throw new DomainError("پاسخ به این سؤال لازم است.");
    return advance(ctx, report, q, null, true);
  }
  if (choice === "o") {
    await setState(ctx.db, ctx.member.userId, { kind: "report_other", reportId: report.id, qkey: q.key });
    await answer(ctx);
    await show(ctx, { text: `${q.text}\n\n✍️ توضیح «سایر» را بنویس و بفرست.`, keyboard: { inline_keyboard: [[{ text: "↩️ بازگشت", callback_data: `rs:${packed}` }]] } });
    return;
  }
  if (choice === "m") {
    const state = await getState(ctx.db, ctx.member.userId);
    const picked = state?.kind === "report_multi" && state.reportId === report.id ? state.picked : [];
    if (!picked.length && q.required) throw new DomainError("دست‌کم یک گزینه انتخاب کن.");
    if (picked.includes(OTHER)) {
      await setState(ctx.db, ctx.member.userId, { kind: "report_other", reportId: report.id, qkey: q.key });
      await answer(ctx);
      await show(ctx, { text: "✍️ توضیح «سایر» را بنویس و بفرست.", keyboard: { inline_keyboard: [[HOME]] } });
      // Keep the selected options with the free text.
      await saveDraftAnswer(ctx.db, report.id, ctx.member.userId, q.key, picked.filter((p) => p !== OTHER));
      return;
    }
    return advance(ctx, report, q, picked.length ? picked : null, true);
  }
  if (choice === "next") {
    if (q.type !== "task_review") throw new DomainError("پاسخ نامعتبر است.");
    const answers = await responsesOf(ctx.db, report.id);
    return advance(ctx, report, q, answers[q.key] ?? { tasks: [] }, true);
  }
  const opt = optionsFor(q)[Number(choice)];
  if (!opt) throw new DomainError("گزینه نامعتبر است.");
  const parsed = choiceAnswer(q, opt.value);
  if (!parsed.ok) throw new DomainError(parsed.error);
  return advance(ctx, report, q, parsed.value, true);
}

/** rm:<report>:<sort>:<idx> — toggles an option of a multi-choice question. */
export async function onReportMultiToggle(ctx: Ctx, packed: string, sort: number, idx: number) {
  const report = await ownReport(ctx, packed);
  const q = await currentQuestion(ctx.db, report.id);
  if (!q || q.sort_order !== sort || q.type !== "multi") { await answer(ctx, "این سؤال دیگر فعال نیست."); return; }
  const opt = optionsFor(q)[idx];
  if (!opt) throw new DomainError("گزینه نامعتبر است.");
  const state = await getState(ctx.db, ctx.member.userId);
  const picked = new Set(state?.kind === "report_multi" && state.reportId === report.id ? state.picked : []);
  if (picked.has(opt.value)) picked.delete(opt.value); else picked.add(opt.value);
  await answer(ctx);
  await presentQuestion(ctx, report, q, { edit: true, picked: [...picked] });
}

/** rt:<report>:<task>:<d|p|n> — task review inside the check-out. */
export async function onReportTask(ctx: Ctx, packedReport: string, packedTask: string, code: string) {
  const report = await ownReport(ctx, packedReport);
  const q = await currentQuestion(ctx.db, report.id);
  if (!q || q.type !== "task_review") { await answer(ctx, "این سؤال دیگر فعال نیست."); return; }
  const taskId = unpackId(packedTask);
  const t = taskId ? await getTask(ctx.db, taskId, ctx.now) : null;
  if (!t || (t.assignee_id !== ctx.member.userId && !t.collaborator_ids.includes(ctx.member.userId))) throw new DomainError("این وظیفه به شما اختصاص ندارد.");
  if (code === "d") await setTaskStatus(ctx.db, t.id, "completed", { userId: ctx.member.userId, isAdmin: false });
  else if (code === "p") await setTaskStatus(ctx.db, t.id, "in_progress", { userId: ctx.member.userId, isAdmin: false });
  const answers = await responsesOf(ctx.db, report.id);
  const prev = (answers[q.key] as { tasks?: string[]; results?: Record<string, string> } | undefined) ?? {};
  const tasks = [...new Set([...(prev.tasks ?? []), t.id])];
  await saveDraftAnswer(ctx.db, report.id, ctx.member.userId, q.key, { tasks, results: { ...(prev.results ?? {}), [t.id]: code } });
  await answer(ctx, code === "d" ? "✅ تکمیل شد" : code === "p" ? "🔵 در حال انجام" : "ثبت شد");
  await presentQuestion(ctx, report, q, { edit: true });
}

/** Text or media sent while a report question is waiting. Returns false when not handled. */
export async function onReportInput(ctx: Ctx, state: BotState, msg: TgMessage): Promise<boolean> {
  if (state.kind !== "report_text" && state.kind !== "report_other" && state.kind !== "report_media") return false;
  const report = await getReport(ctx.db, state.reportId);
  if (!report || report.user_id !== ctx.member.userId) { await clearState(ctx.db, ctx.member.userId); return false; }
  const q = await currentQuestion(ctx.db, report.id);
  if (!q || q.key !== state.qkey) { await clearState(ctx.db, ctx.member.userId); return false; }

  let value: unknown;
  if (state.kind === "report_media") {
    const file = q.type === "image" ? msg.photo?.[msg.photo.length - 1] ?? (msg.document?.mime_type?.startsWith("image/") ? msg.document : undefined)
      : q.type === "video" ? msg.video ?? msg.animation ?? (msg.document?.mime_type?.startsWith("video/") ? msg.document : undefined)
      : q.type === "voice" ? msg.voice ?? msg.audio
      : msg.document ?? msg.photo?.[msg.photo.length - 1] ?? msg.video ?? msg.audio;
    if (!file) { await send(ctx, "📎 لطفاً فایل از نوع خواسته‌شده را بفرست."); return true; }
    // Only Telegram's file reference is stored; the file itself stays on Telegram.
    value = { file_id: file.file_id, file_unique_id: file.file_unique_id, type: q.type, file_name: file.file_name ?? null, size: file.file_size ?? null, message_id: msg.message_id, caption: msg.caption ?? null };
  } else {
    const text = (msg.text ?? "").trim();
    if (!text) { await send(ctx, "✍️ لطفاً پاسخ را به‌صورت متن بفرست."); return true; }
    if (state.kind === "report_other") {
      const answers = await responsesOf(ctx.db, report.id);
      const prev = Array.isArray(answers[q.key]) ? (answers[q.key] as string[]) : null;
      value = prev ? [...prev, { other: text.slice(0, 1000) }] : { choice: OTHER, other: text.slice(0, 1000) };
    } else {
      const parsed = parseTypedAnswer(q, text);
      if (!parsed.ok) { await send(ctx, `⚠️ ${parsed.error}`); return true; }
      value = parsed.value;
    }
  }
  await advance(ctx, report, q, value, false);
  return true;
}
