/**
 * Message builders shared by the bot (on demand) and the scheduler
 * (warm-up, reports). Each returns final HTML text and a keyboard.
 */
import { taskStatusLabel, TASK_STATUSES } from "../calendar/validation";
import { addDays, tehranInstant, tehranNow } from "../dates";
import type { Db } from "../db-types";
import { usableFeatures } from "../features/registry";
import { optionsFor, OTHER, type Question } from "../reports/engine";
import { listContent, type ContentRow } from "../repo/content";
import { enabledFeaturesFor } from "../repo/features";
import { renderTemplate } from "../repo/notifications";
import { publicationSlots, PUB_REASONS, PUB_STATUSES, type PubSlot } from "../repo/publication";
import { getQuestions, responsesOf, type ReportSession } from "../repo/reports";
import { listBlockers, listTasks, listTimeRequests, type TaskRow } from "../repo/tasks";
import { formatJalali, toPersianDigits } from "../time";
import { cb, packId } from "./ids";
import { escapeHtml as esc } from "./texts";
import type { InlineButton, InlineKeyboard } from "./types";

export interface View { text: string; keyboard: InlineKeyboard }

const HOME: InlineButton = { text: "🏠 منوی اصلی", callback_data: "menu" };
const kb = (rows: InlineButton[][]): InlineKeyboard => ({ inline_keyboard: [...rows.filter((r) => r.length)] });

export function dateLabel(date: string): string {
  return formatJalali(tehranInstant(date, "12:00"));
}

function deadlineLabel(d: string | Date | null): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(d));
}

const ROLE_LABEL: Record<string, string> = { producer_id: "تولید", designer_id: "طراحی", editor_id: "تدوین", publisher_id: "انتشار", approver_id: "تأیید" };

function contentLine(c: ContentRow, userId?: string): string {
  const roles = userId ? Object.entries(ROLE_LABEL).filter(([k]) => (c as unknown as Record<string, unknown>)[k] === userId).map(([, v]) => v) : [];
  const platforms = c.platforms.map((p) => p.name).join("، ");
  const time = c.publish_time ? ` ${toPersianDigits(c.publish_time)}` : "";
  return `• <b>${esc(c.title)}</b>${time}${c.content_type ? ` — ${esc(c.content_type)}` : ""}\n   ${esc(platforms || "بدون پلتفرم")} · مرحله: ${esc(c.stage_name)}${roles.length ? ` · نقش شما: ${roles.join("، ")}` : ""}`;
}

function taskLine(t: TaskRow): string {
  const st = TASK_STATUSES.find((s) => s.value === t.status);
  const dl = t.deadline ? ` · ددلاین ${deadlineLabel(t.deadline)}` : "";
  return `${st?.emoji ?? "•"} ${esc(t.title)}${dl}${t.overdue ? " ⚠️" : ""}`;
}

async function features(db: Db, userId: string) {
  return usableFeatures(await enabledFeaturesFor(db, userId));
}

/** Content and tasks of one day for a member (offset 0 = today). */
export async function dayView(db: Db, userId: string, offset: number, now: Date): Promise<View> {
  const date = addDays(tehranNow(now).date, offset);
  const on = await features(db, userId);
  const title = offset === 0 ? "📅 برنامه امروز" : offset === 1 ? "📆 برنامه فردا" : "🗓 برنامه پس‌فردا";
  const parts = [`<b>${title}</b> — ${dateLabel(date)}`];
  if (on.has("content_calendar")) {
    const content = await listContent(db, { from: date, to: date, userId });
    parts.push("", "🎬 <b>محتواها</b>", content.length ? content.map((c) => contentLine(c, userId)).join("\n") : "محتوایی برای شما ثبت نشده است.");
  }
  if (on.has("task_management")) {
    const tasks = (await listTasks(db, { assigneeId: userId, status: "open", includeTemplates: false, limit: 50 }, now))
      .filter((t) => (t.deadline && tehranNow(new Date(t.deadline)).date === date) || (offset === 0 && t.overdue));
    parts.push("", "🎯 <b>وظایف</b>", tasks.length ? tasks.map(taskLine).join("\n") : "وظیفه‌ای با ددلاین این روز ندارید.");
  }
  const nav: InlineButton[] = [0, 1, 2].filter((o) => o !== offset).map((o) => ({ text: o === 0 ? "امروز" : o === 1 ? "فردا" : "پس‌فردا", callback_data: cb("day", o) }));
  return { text: parts.join("\n"), keyboard: kb([nav, [HOME]]) };
}

/** Morning message (spec section 09). */
export async function warmupView(db: Db, userId: string, now: Date): Promise<View> {
  const [u] = await db.query<{ full_name: string }>(`select full_name from users where id = $1`, [userId]);
  const today = tehranNow(now).date;
  const on = await features(db, userId);
  const parts = [await renderTemplate(db, "warmup.greeting", { name: u.full_name, date: dateLabel(today) })];
  const section = (title: string, lines: string[], empty: string) => parts.push("", `<b>${title}</b>`, lines.length ? lines.join("\n") : empty);
  let tasks: TaskRow[] = [];
  if (on.has("content_calendar")) {
    for (const [offset, title] of [[0, "📅 برنامه امروز:"], [1, "📌 برنامه فردا:"], [2, "📌 برنامه پس‌فردا:"]] as const) {
      const d = addDays(today, offset);
      const c = await listContent(db, { from: d, to: d, userId });
      section(title, c.map((x) => contentLine(x, userId)), "—");
    }
  }
  if (on.has("task_management")) {
    tasks = await listTasks(db, { assigneeId: userId, status: "open", includeTemplates: false, limit: 50 }, now);
    const todayTasks = tasks.filter((t) => !t.overdue && (!t.deadline || tehranNow(new Date(t.deadline)).date <= addDays(today, 2)));
    section("🎯 وظایف اختصاصی شما:", todayTasks.map(taskLine), "وظیفه بازی ندارید.");
    const overdue = tasks.filter((t) => t.overdue);
    if (overdue.length) section("⚠️ موارد نیازمند پیگیری:", overdue.map(taskLine), "");
  }
  const rows: InlineButton[][] = [
    [{ text: "✅ برنامه را مشاهده کردم", callback_data: "w:ack" }, { text: "▶️ شروع فعالیت", callback_data: "w:start" }],
  ];
  const second: InlineButton[] = [];
  if (on.has("task_management")) second.push({ text: "🎯 مشاهده وظایف", callback_data: "tasks" }, { text: "⚠️ اعلام مانع", callback_data: "blocker" });
  rows.push(second);
  if (on.has("task_management")) rows.push([{ text: "🕒 درخواست تغییر زمان", callback_data: "tr" }]);
  return { text: parts.join("\n").slice(0, 4000), keyboard: kb(rows) };
}

export async function taskListView(db: Db, userId: string, now: Date): Promise<View> {
  const tasks = await listTasks(db, { assigneeId: userId, status: "open", includeTemplates: false, limit: 20 }, now);
  if (!tasks.length) return { text: "🎯 <b>وظایف من</b>\n\nوظیفه بازی ندارید. 👌", keyboard: kb([[HOME]]) };
  return {
    text: `🎯 <b>وظایف من</b> (${toPersianDigits(tasks.length)})\n\n${tasks.map(taskLine).join("\n")}\n\nبرای تغییر وضعیت، وظیفه را انتخاب کن.`,
    keyboard: kb([...tasks.slice(0, 12).map((t) => [{ text: `${TASK_STATUSES.find((s) => s.value === t.status)?.emoji ?? ""} ${t.title}`.slice(0, 60), callback_data: cb("t", packId(t.id)) }]), [HOME]]),
  };
}

export const TASK_ACTIONS: { code: string; status: TaskRow["status"]; label: string }[] = [
  { code: "p", status: "in_progress", label: "🔵 در حال انجام" },
  { code: "d", status: "completed", label: "✅ انجام شد" },
  { code: "b", status: "blocked", label: "🔴 مسدود" },
  { code: "r", status: "under_review", label: "🟣 آماده بررسی" },
  { code: "o", status: "todo", label: "⚪ برای انجام" },
];

export function taskView(t: TaskRow): View {
  const lines = [
    `🎯 <b>${esc(t.title)}</b>`,
    `وضعیت: ${taskStatusLabel(t.status)} · پیشرفت: ${toPersianDigits(t.progress)}٪`,
    t.deadline ? `ددلاین: ${deadlineLabel(t.deadline)}${t.overdue ? " ⚠️ گذشته" : ""}` : "",
    t.content_title ? `محتوا: ${esc(t.content_title)}` : "",
    t.description ? `\n${esc(t.description.slice(0, 1000))}` : "",
    t.depends_on.length ? `\n🔗 وابسته به: ${t.depends_on.map((d) => `${esc(d.title)} (${taskStatusLabel(d.status)})`).join("، ")}` : "",
  ].filter(Boolean);
  const id = packId(t.id);
  const actions = TASK_ACTIONS.filter((a) => a.status !== t.status).map((a) => ({ text: a.label, callback_data: cb("ts", id, a.code) }));
  const progress = [25, 50, 75].filter((p) => p > t.progress && t.status !== "completed").map((p) => ({ text: `${toPersianDigits(p)}٪`, callback_data: cb("tp", id, p) }));
  return {
    text: lines.join("\n"),
    keyboard: kb([actions.slice(0, 2), actions.slice(2, 4), progress,
      [{ text: "⚠️ اعلام مانع", callback_data: cb("bt", id) }, { text: "🕒 تمدید زمان", callback_data: cb("tr", id) }],
      [{ text: "↩️ وظایف من", callback_data: "tasks" }, HOME]]),
  };
}

// ------------------------------------------------------------- reports
export async function questionView(db: Db, report: ReportSession, q: Question, intro?: string, now = new Date(), picked: string[] = []): Promise<View> {
  const questions = await getQuestions(db, report.template_id);
  const step = questions.findIndex((x) => x.key === q.key) + 1;
  const head = `${intro ? `${intro}\n\n` : ""}<b>${esc(report.title)}</b> · سؤال ${toPersianDigits(step)} از ${toPersianDigits(questions.length)}\n\n${esc(q.text)}`;
  const rid = packId(report.id);
  const rows: InlineButton[][] = [];
  if (q.type === "task_review") {
    const tasks = await listTasks(db, { assigneeId: report.user_id, status: "open", includeTemplates: false, limit: 8 }, now);
    const answers = await responsesOf(db, report.id);
    const reviewed = new Set(((answers[q.key] as { tasks?: string[] } | undefined)?.tasks) ?? []);
    const body = tasks.length ? tasks.map((t) => `${reviewed.has(t.id) ? "☑️" : "▫️"} ${taskLine(t)}`).join("\n") : "وظیفه بازی ندارید.";
    for (const t of tasks) {
      const tid = packId(t.id);
      rows.push([{ text: `✅ ${t.title}`.slice(0, 40), callback_data: cb("rt", rid, tid, "d") }, { text: "🔵 ادامه دارد", callback_data: cb("rt", rid, tid, "p") }, { text: "🔴 انجام نشد", callback_data: cb("rt", rid, tid, "n") }]);
    }
    rows.push([{ text: "➡️ ادامه", callback_data: cb("rq", rid, q.sort_order, "next") }]);
    return { text: `${head}\n\n${body}`, keyboard: kb(rows) };
  }
  const opts = optionsFor(q);
  if (["yes_no", "single", "rating"].includes(q.type)) {
    const buttons = opts.map((o, i) => ({ text: o.label, callback_data: cb("rq", rid, q.sort_order, o.value === OTHER ? "o" : i) }));
    for (let i = 0; i < buttons.length; i += q.type === "rating" ? 5 : 2) rows.push(buttons.slice(i, i + (q.type === "rating" ? 5 : 2)));
  } else if (q.type === "multi") {
    const chosen = new Set(picked);
    opts.forEach((o, i) => rows.push([{ text: `${chosen.has(o.value) ? "☑️" : "▫️"} ${o.label}`, callback_data: cb("rm", rid, q.sort_order, i) }]));
    rows.push([{ text: "✔️ ثبت انتخاب‌ها", callback_data: cb("rq", rid, q.sort_order, "m") }]);
  }
  const hint = q.type === "text" ? "\n\n✍️ پاسخ را تایپ کن و بفرست."
    : q.type === "number" ? "\n\n🔢 عدد را بفرست."
    : q.type === "url" ? "\n\n🔗 لینک را بفرست."
    : ["image", "video", "voice", "file"].includes(q.type) ? `\n\n📎 ${q.type === "image" ? "تصویر" : q.type === "video" ? "ویدیو" : q.type === "voice" ? "پیام صوتی" : "فایل"} را همین‌جا بفرست.` : "";
  if (!q.required) rows.push([{ text: "⏭ رد کردن", callback_data: cb("rq", rid, q.sort_order, "s") }]);
  rows.push([{ text: "⏸ بعداً ادامه می‌دهم", callback_data: "menu" }]);
  return { text: head + hint, keyboard: kb(rows) };
}

export async function reportListView(reports: ReportSession[]): Promise<View> {
  if (!reports.length) return { text: "📊 <b>ثبت گزارش</b>\n\nگزارش بازی برای امروز ندارید. 👌", keyboard: kb([[HOME]]) };
  return {
    text: "📊 <b>ثبت گزارش</b>\n\nگزارش موردنظر را انتخاب کن:",
    keyboard: kb([...reports.map((r) => [{ text: `${r.status === "in_progress" ? "⏯ ادامه" : "📝"} ${r.title} — ${dateLabel(r.report_date)}`.slice(0, 60), callback_data: cb("rs", packId(r.id)) }]), [HOME]]),
  };
}

// --------------------------------------------------------- publication
export function slotEmoji(s: PubSlot): string {
  return s.status ? PUB_STATUSES.find((x) => x.value === s.status)?.emoji ?? "•" : "⬜";
}

export async function pubListView(db: Db, userId: string, now: Date, isAdmin = false): Promise<View> {
  const today = tehranNow(now).date;
  const slots = await publicationSlots(db, today, today, isAdmin ? {} : { userId });
  const platforms = await db.query<{ id: string; name: string }>(`select id, name from platforms where deleted_at is null and is_active order by sort_order`);
  const text = slots.length
    ? `📢 <b>وضعیت انتشار امروز</b> — ${dateLabel(today)}\n\n${slots.map((s) => `${slotEmoji(s)} ${esc(s.platform)} — ${esc(s.title)}${s.publish_time ? ` (${toPersianDigits(s.publish_time)})` : ""}`).join("\n")}\n\nبرای ثبت وضعیت، مورد را انتخاب کن. ⬜ = گزارش‌نشده`
    : `📢 <b>وضعیت انتشار امروز</b>\n\nانتشار برنامه‌ریزی‌شده‌ای برای شما ثبت نشده است.`;
  return {
    text,
    keyboard: kb([
      ...slots.slice(0, 15).map((s) => [{ text: `${slotEmoji(s)} ${s.platform} · ${s.title}`.slice(0, 60), callback_data: cb("pv", packId(s.content_id) + packId(s.platform_id)) }]),
      platforms.length ? [{ text: "➕ انتشار خارج از تقویم", callback_data: "po" }] : [],
      [HOME],
    ]),
  };
}

export function pubSlotView(s: PubSlot): View {
  const key = packId(s.content_id) + packId(s.platform_id);
  return {
    text: `📱 <b>${esc(s.platform)}</b>\n\nمحتوای امروز: ${esc(s.title)}${s.publish_time ? `\nساعت: ${toPersianDigits(s.publish_time)}` : ""}\nوضعیت فعلی: ${s.status ? PUB_STATUSES.find((x) => x.value === s.status)?.label : "گزارش نشده"}${s.post_url ? `\nلینک: ${esc(s.post_url)}` : ""}\n\nآیا محتوا منتشر شده است؟`,
    keyboard: kb([
      ...[[0, 1], [2, 3], [4]].map((idx) => idx.map((i) => ({ text: `${PUB_STATUSES[i].emoji} ${PUB_STATUSES[i].label}`, callback_data: cb("ps", key, i) }))),
      [{ text: "↩️ فهرست انتشار", callback_data: "pub" }, HOME],
    ]),
  };
}

export function pubReasonView(contentId: string, platformId: string): View {
  const key = packId(contentId) + packId(platformId);
  return {
    text: "❌ دلیل منتشر نشدن را انتخاب کن:",
    keyboard: kb([...PUB_REASONS.map((r, i) => [{ text: r.label, callback_data: cb("pr", key, i) }]), [{ text: "↩️ بازگشت", callback_data: cb("pv", key) }]]),
  };
}

// ------------------------------------------------------------- admin
export async function adminTodayView(db: Db, now: Date): Promise<View> {
  const today = tehranNow(now).date;
  const [s] = await db.query<Record<string, number>>(
    `select
       (select count(*)::int from warmup_deliveries where warmup_date = $1::date) as warmups,
       (select count(*)::int from warmup_deliveries where warmup_date = $1::date and acknowledged_at is not null) as acks,
       (select count(*)::int from daily_reports d join report_templates t on t.id = d.template_id where d.report_date = $1::date and t.kind = 'checkout') as reports,
       (select count(*)::int from daily_reports d join report_templates t on t.id = d.template_id where d.report_date = $1::date and t.kind = 'checkout' and d.status = 'submitted') as submitted,
       (select count(*)::int from tasks where deleted_at is null and recurrence is null and (deadline at time zone 'Asia/Tehran')::date = $1::date) as tasks_due,
       (select count(*)::int from tasks where deleted_at is null and recurrence is null and status = 'completed' and (completed_at at time zone 'Asia/Tehran')::date = $1::date) as tasks_done,
       (select count(*)::int from tasks where deleted_at is null and recurrence is null and deadline < $2::timestamptz and status not in ('completed', 'cancelled')) as overdue,
       (select count(*)::int from blockers where status = 'open') as blockers`, [today, now.toISOString()]);
  const slots = await publicationSlots(db, today, today);
  const pub = (st: string | null) => slots.filter((x) => x.status === st).length;
  const text = [
    `📊 <b>وضعیت امروز</b> — ${dateLabel(today)}`, "",
    `☀️ پیام صبحگاهی: ${toPersianDigits(s.acks)} از ${toPersianDigits(s.warmups)} تأیید شده`,
    `📋 گزارش پایان روز: ${toPersianDigits(s.submitted)} از ${toPersianDigits(s.reports)} ثبت شده`,
    `🎯 وظایف امروز: ${toPersianDigits(s.tasks_due)} · تکمیل‌شده امروز: ${toPersianDigits(s.tasks_done)} · معوق: ${toPersianDigits(s.overdue)}`,
    `📢 انتشار: ${toPersianDigits(slots.length)} برنامه‌ریزی‌شده · ✅ ${toPersianDigits(pub("published") + pub("published_late"))} · ❌ ${toPersianDigits(pub("not_published"))} · ⬜ ${toPersianDigits(pub(null))} گزارش‌نشده`,
    `🚧 موانع باز: ${toPersianDigits(s.blockers)}`,
  ].join("\n");
  return { text, keyboard: kb([[{ text: "⚠️ موارد نیازمند پیگیری", callback_data: "a_followup" }, { text: "📅 تقویم امروز", callback_data: "a_calendar" }], [HOME]]) };
}

export async function adminCalendarView(db: Db, offset: number, now: Date): Promise<View> {
  const date = addDays(tehranNow(now).date, offset);
  const content = await listContent(db, { from: date, to: date });
  const slots = await publicationSlots(db, date, date);
  const lines = content.map((c) => {
    const st = slots.filter((s) => s.content_id === c.id).map((s) => `${slotEmoji(s)}${esc(s.platform)}`).join(" ");
    return `• <b>${esc(c.title)}</b>${c.publish_time ? ` ${toPersianDigits(c.publish_time)}` : ""} — ${esc(c.stage_name)}\n   ${st || "بدون پلتفرم"}${c.producer ? ` · ${esc(c.producer)}` : ""}`;
  });
  const nav = [0, 1, 2].filter((o) => o !== offset).map((o) => ({ text: o === 0 ? "امروز" : o === 1 ? "فردا" : "پس‌فردا", callback_data: cb("ac", o) }));
  return { text: `📅 <b>تقویم محتوایی</b> — ${dateLabel(date)}\n\n${lines.length ? lines.join("\n") : "محتوایی ثبت نشده است."}`.slice(0, 4000), keyboard: kb([nav, [HOME]]) };
}

export async function followupView(db: Db, now: Date, panelUrl: string | null): Promise<View> {
  const today = tehranNow(now).date;
  const overdue = await listTasks(db, { status: "overdue", includeTemplates: false, limit: 15 }, now);
  const blockers = await listBlockers(db, { status: "open" });
  const unreported = (await publicationSlots(db, addDays(today, -1), today)).filter((s) => !s.status);
  const requests = await listTimeRequests(db, "pending");
  const sec = (title: string, lines: string[]) => (lines.length ? `\n<b>${title}</b> (${toPersianDigits(lines.length)})\n${lines.slice(0, 10).join("\n")}` : "");
  const text = [
    "⚠️ <b>موارد نیازمند پیگیری</b>",
    sec("وظایف عقب‌افتاده", overdue.map((t) => `• ${esc(t.title)} — ${esc(t.assignee ?? "بدون مسئول")}`)),
    sec("موانع باز", blockers.map((b) => `• ${esc(b.user_name)}: ${esc(b.task ?? b.description ?? b.category)}`)),
    sec("انتشار گزارش‌نشده", unreported.map((s) => `• ${esc(s.platform)} — ${esc(s.title)}`)),
    sec("درخواست تغییر زمان", requests.map((r) => `• ${esc(r.user_name)}${r.task ? `: ${esc(r.task)}` : ""}`)),
  ].filter(Boolean).join("\n");
  const rows: InlineButton[][] = [];
  if (panelUrl) rows.push([{ text: "⚙️ رسیدگی در پنل", url: `${panelUrl}/followups` }]);
  rows.push([HOME]);
  return { text: text === "⚠️ <b>موارد نیازمند پیگیری</b>" ? `${text}\n\nموردی برای پیگیری نیست. 👌` : text.slice(0, 4000), keyboard: kb(rows) };
}
