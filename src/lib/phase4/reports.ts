/**
 * Weekly (spec 22) and monthly management reports: computed from real
 * data, stored as snapshots, summarised in Telegram with drill-down menus,
 * shown in full in the panel.
 */
import { addDays } from "../dates";
import type { Db } from "../db-types";
import { env } from "../env";
import { jalaliMonth, toJalali } from "../jalali";
import { computePeriod, delta, type PeriodKpis } from "../kpi/period";
import { BLOCKER_CATEGORIES } from "../repo/tasks";
import { cb, packId } from "../telegram/ids";
import type { InlineButton } from "../telegram/types";
import { dateLabel, type View } from "../telegram/views";

export interface Outlook {
  content: { id: string; title: string; publish_date: string; stage: string }[];
  campaigns: { name: string; start_date: string | null; end_date: string | null }[];
  important_tasks: { title: string; assignee: string | null; deadline: string }[];
  sensitive_deadlines: { title: string; assignee: string | null; deadline: string }[];
  risks: string[];
}

export interface ReportData {
  kind: "weekly" | "monthly";
  current: PeriodKpis;
  previous: PeriodKpis;
  comparison: Record<string, number | null>;
  outlook: Outlook;
  ai: string | null;
}

/** Optional AI analysis added by phase 5 when its module is enabled. */
let aiAnalyser: ((db: Db, data: Omit<ReportData, "ai">) => Promise<string | null>) | null = null;
export function registerAiAnalysis(fn: typeof aiAnalyser) { aiAnalyser = fn; }

/** The period a report sent on `date` covers: N days ending the day before. */
export async function weeklyPeriod(db: Db, date: string): Promise<{ from: string; to: string }> {
  const [r] = await db.query<{ value: { length_days?: number } }>(`select value from system_settings where key = 'weekly_report_period'`);
  const len = Math.max(1, Math.min(14, Number(r?.value?.length_days ?? 6)));
  const to = addDays(date, -1);
  return { from: addDays(to, -(len - 1)), to };
}

export function previousMonthPeriod(date: string): { from: string; to: string; jy: number; jm: number } {
  const { jy, jm } = toJalali(date);
  const prev = jm === 1 ? { jy: jy - 1, jm: 12 } : { jy, jm: jm - 1 };
  const m = jalaliMonth(prev.jy, prev.jm);
  return { from: m.first, to: addDays(m.first, m.days - 1), ...prev };
}

async function outlook(db: Db, from: string, now: Date): Promise<Outlook> {
  const to = addDays(from, 6);
  const content = await db.query<Outlook["content"][number]>(
    `select c.id, c.title, c.publish_date::text as publish_date, ws.name as stage from content_items c join workflow_stages ws on ws.key = c.stage
      where c.deleted_at is null and c.status = 'active' and c.publish_date between $1::date and $2::date order by c.publish_date limit 30`, [from, to]);
  const campaigns = await db.query<Outlook["campaigns"][number]>(
    `select name, start_date::text as start_date, end_date::text as end_date from campaigns
      where deleted_at is null and status in ('planned', 'active') and (start_date is null or start_date <= $2::date) and (end_date is null or end_date >= $1::date)
      order by start_date nulls last limit 10`, [from, to]);
  const important = await db.query<Outlook["important_tasks"][number]>(
    `select t.title, u.full_name as assignee, t.deadline::text as deadline from tasks t left join users u on u.id = t.assignee_id
      where t.deleted_at is null and t.recurrence is null and t.status not in ('completed', 'cancelled') and t.priority in ('high', 'urgent')
        and (t.deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date order by t.deadline limit 15`, [from, to]);
  const sensitive = await db.query<Outlook["sensitive_deadlines"][number]>(
    `select t.title, u.full_name as assignee, t.deadline::text as deadline from tasks t left join users u on u.id = t.assignee_id
      where t.deleted_at is null and t.recurrence is null and t.status not in ('completed', 'cancelled')
        and (t.deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date order by t.deadline limit 10`, [from, addDays(from, 2)]);
  const risks: string[] = [];
  const [notReady] = await db.query<{ n: number }>(
    `select count(*)::int as n from content_items c join workflow_stages ws on ws.key = c.stage
      where c.deleted_at is null and c.status = 'active' and c.publish_date between $1::date and $2::date
        and ws.sort_order < (select sort_order from workflow_stages where is_publication limit 1)`, [from, addDays(from, 2)]);
  if (notReady.n) risks.push(`${notReady.n} محتوای سه روز آینده هنوز به مرحله انتشار نرسیده است.`);
  const [noOwner] = await db.query<{ n: number }>(`select count(*)::int as n from content_items where deleted_at is null and status = 'active' and publisher_id is null and publish_date between $1::date and $2::date`, [from, to]);
  if (noOwner.n) risks.push(`${noOwner.n} محتوای هفته آینده مسئول انتشار ندارد.`);
  const [pend] = await db.query<{ n: number }>(`select count(*)::int as n from approval_requests r join content_items c on c.id = r.content_id where r.status = 'open' and c.publish_date <= $1::date`, [addDays(from, 2)]);
  if (pend.n) risks.push(`${pend.n} محتوای نزدیک به انتشار منتظر تأیید است.`);
  const [overdue] = await db.query<{ n: number }>(`select count(*)::int as n from tasks where deleted_at is null and recurrence is null and status not in ('completed', 'cancelled') and deadline < $1::timestamptz`, [now.toISOString()]);
  if (overdue.n) risks.push(`${overdue.n} وظیفه عقب‌افتاده باز است.`);
  return { content, campaigns, important_tasks: important, sensitive_deadlines: sensitive, risks };
}

function compare(c: PeriodKpis, p: PeriodKpis): Record<string, number | null> {
  const memberAvg = (k: PeriodKpis) => k.members.length ? k.members.filter((m) => m.warmups).length : null;
  return {
    content: c.content.planned_unique - p.content.planned_unique,
    publications: c.content.published_slots - p.content.published_slots,
    calendar_achievement: delta(c.content.calendar_achievement, p.content.calendar_achievement),
    on_time_rate: delta(c.tasks.on_time_rate, p.tasks.on_time_rate),
    quality: delta(c.quality.avg, p.quality.avg),
    delays: c.delays.attributable + c.delays.external - (p.delays.attributable + p.delays.external),
    participation: delta(c.reporting.compliance, p.reporting.compliance),
    active_reporters: delta(memberAvg(c), memberAvg(p)),
  };
}

export async function buildReport(db: Db, kind: "weekly" | "monthly", from: string, to: string, now: Date): Promise<ReportData> {
  const days = Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000) + 1;
  const prevPeriod = kind === "monthly" ? previousMonthPeriod(from) : { from: addDays(from, -days), to: addDays(from, -1) };
  const [current, previous] = await Promise.all([computePeriod(db, from, to, now), computePeriod(db, prevPeriod.from, prevPeriod.to, now)]);
  const base = { kind, current, previous, comparison: compare(current, previous), outlook: await outlook(db, addDays(to, 2), now) };
  let ai: string | null = null;
  if (aiAnalyser) {
    try { ai = await aiAnalyser(db, base); } catch { ai = null; }
  }
  return { ...base, ai };
}

export async function storeWeekly(db: Db, data: ReportData, actorId: string | null): Promise<string> {
  const { from, to } = data.current;
  const [{ id }] = await db.query<{ id: string }>(
    `insert into weekly_reports (period_from, period_to, data, generated_by) values ($1::date, $2::date, $3::jsonb, $4)
     on conflict (period_from, period_to) do update set data = excluded.data, generated_at = now(), generated_by = excluded.generated_by returning id`,
    [from, to, JSON.stringify(data), actorId]);
  for (const m of data.current.members) {
    await db.query(
      `insert into performance_metrics (user_id, period_from, period_to, metrics) values ($1, $2::date, $3::date, $4::jsonb)
       on conflict (user_id, period_from, period_to) do update set metrics = excluded.metrics`, [m.user_id, from, to, JSON.stringify(m)]);
  }
  return id;
}

export async function storeMonthly(db: Db, data: ReportData, jy: number, jm: number): Promise<string> {
  const [{ id }] = await db.query<{ id: string }>(
    `insert into monthly_reports (jalali_year, jalali_month, period_from, period_to, data) values ($1, $2, $3::date, $4::date, $5::jsonb)
     on conflict (jalali_year, jalali_month) do update set data = excluded.data, generated_at = now() returning id`,
    [jy, jm, data.current.from, data.current.to, JSON.stringify(data)]);
  return id;
}

export async function getStoredReport(db: Db, kind: "weekly" | "monthly", id: string): Promise<{ id: string; data: ReportData; generated_at: string } | null> {
  const [r] = await db.query<{ id: string; data: ReportData; generated_at: string }>(
    `select id, data, generated_at from ${kind === "weekly" ? "weekly_reports" : "monthly_reports"} where id = $1`, [id]);
  return r ?? null;
}

// ------------------------------------------------------------ Telegram
const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("fa-IR"));
const pc = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("fa-IR")}٪`);
const sign = (v: number | null, unit = "") => (v === null ? "—" : `${v > 0 ? "▲ +" : v < 0 ? "▼ " : "= "}${Math.abs(v).toLocaleString("fa-IR")}${unit}`);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const catLabel = (c: string) => BLOCKER_CATEGORIES.find((x) => x.value === c)?.label ?? c;

export function summaryView(id: string, d: ReportData): View {
  const c = d.current;
  const title = d.kind === "weekly" ? "📈 گزارش مدیریتی هفته" : "📈 گزارش مدیریتی ماه";
  const lines = [
    `<b>${title}</b>`, `${dateLabel(c.from)} تا ${dateLabel(c.to)}`, "",
    "<b>خلاصه</b>",
    `👥 اعضای فعال: ${n(c.team.active_members)}`,
    `🎯 وظایف: ${n(c.tasks.planned)} برنامه‌ریزی‌شده · ${n(c.tasks.completed)} تکمیل‌شده · ${n(c.tasks.overdue_open)} عقب‌افتاده`,
    `⏱ تحویل به‌موقع: ${pc(c.tasks.on_time_rate)} (${n(c.tasks.on_time)} از ${n(c.tasks.due)})`,
    `📅 تحقق تقویم: ${pc(c.content.calendar_achievement)} (${n(c.content.published_slots)} از ${n(c.content.eligible_slots)} انتشار گزارش‌شده)`,
    `🎬 محتوا: ${n(c.content.planned_unique)} یکتا · ${n(c.content.published_slots)} انتشار · ${n(c.content.unreported_slots)} بدون گزارش`,
    `📋 ثبت گزارش روزانه: ${pc(c.reporting.compliance)}`,
    c.quality.avg !== null ? `⭐ میانگین کیفیت: ${n(c.quality.avg)} (${n(c.quality.scored_items)} محتوای امتیازدار)` : "⭐ کیفیت: امتیازی ثبت نشده",
    "", "<b>نیازمند تصمیم مدیر</b>",
    `🚧 موانع باز: ${n(c.decisions_needed.open_blockers)} · 🕒 درخواست زمان: ${n(c.decisions_needed.time_requests)} · ✅ منتظر تأیید: ${n(c.decisions_needed.pending_approvals)}`,
  ];
  if (c.blockers.categories.length) lines.push(`مهم‌ترین موانع: ${c.blockers.categories.slice(0, 3).map((x) => `${catLabel(x.category)} (${n(x.n)})`).join("، ")}`);
  if (d.outlook.risks.length) lines.push("", "<b>ریسک‌های هفته آینده</b>", ...d.outlook.risks.map((r) => `• ${esc(r)}`));
  if (d.ai) lines.push("", "<b>🤖 تحلیل هوشمند</b>", esc(d.ai.slice(0, 900)));
  const p = packId(id);
  const k = d.kind === "weekly" ? "w" : "m";
  const panel = env.appUrl;
  const rows: InlineButton[][] = [
    panel ? [{ text: "📄 مشاهده گزارش کامل", url: `${panel}/reports/${d.kind}/${id}` }] : [],
    [{ text: "👥 عملکرد اعضا", callback_data: cb("wr", k, p, "m") }, { text: "📱 عملکرد پلتفرم‌ها", callback_data: cb("wr", k, p, "p") }],
    [{ text: "⏰ بررسی تأخیرها", callback_data: cb("wr", k, p, "d") }, { text: "📊 مقایسه دوره قبل", callback_data: cb("wr", k, p, "c") }],
    panel ? [{ text: "⬇️ دریافت خروجی", url: `${panel}/exports?from=${c.from}&to=${c.to}` }] : [],
  ];
  return { text: lines.join("\n").slice(0, 4000), keyboard: { inline_keyboard: rows.filter((r) => r.length) } };
}

export function sectionView(id: string, d: ReportData, section: string): View {
  const c = d.current;
  const back: InlineButton[] = [{ text: "↩️ خلاصه گزارش", callback_data: cb("wr", d.kind === "weekly" ? "w" : "m", packId(id), "s") }];
  let text: string;
  switch (section) {
    case "m":
      text = ["<b>👥 عملکرد اعضا</b>", ...c.members.filter((m) => m.tasks_assigned || m.content_produced || m.reports_expected).map((m) =>
        `\n<b>${esc(m.name)}</b>${m.job_title ? ` — ${esc(m.job_title)}` : ""}\nوظایف ${n(m.tasks_completed)}/${n(m.tasks_assigned)} · به‌موقع ${pc(m.on_time_rate)} · محتوا ${n(m.content_produced)} · کیفیت ${n(m.avg_quality)} · اصلاح ${n(m.corrections)} · گزارش ${pc(m.reporting_rate)} · تأخیر قابل انتساب ${n(m.attributable_delays)}`)].join("\n");
      break;
    case "p":
      text = ["<b>📱 عملکرد پلتفرم‌ها</b>", ...c.platforms.map((p) =>
        `\n<b>${esc(p.platform)}</b>\nبرنامه‌ریزی‌شده ${n(p.planned)} · منتشرشده ${n(p.published)} · با تأخیر ${n(p.published_late)} · منتشرنشده ${n(p.not_published)} · بدون گزارش ${n(p.unreported)}${p.off_calendar ? ` · خارج از تقویم ${n(p.off_calendar)}` : ""}`),
        `\nیک محتوا در چند پلتفرم = یک محتوای یکتا و چند انتشار.`].join("\n");
      break;
    case "d":
      text = ["<b>⏰ تأخیرها</b>",
        `قابل انتساب به فرد: ${n(c.delays.attributable)}`, `خارج از اختیار فرد (تأیید، وابستگی، مشکل فنی، منابع): ${n(c.delays.external)}`,
        `انتشار معوق به دلیل تأیید مدیر: ${n(c.management.approval_delayed_publications)}`,
        `میانگین زمان تصمیم مدیر: ${c.management.avg_decision_minutes === null ? "—" : `${n(Math.round(c.management.avg_decision_minutes / 6) / 10)} ساعت`}`,
        c.delays.reasons.length ? `\nدلایل اعلام‌شده در گزارش پایان روز:\n${c.delays.reasons.map((r) => `• ${esc(catLabel(r.reason))}: ${n(r.n)}`).join("\n")}` : ""].join("\n");
      break;
    case "c": {
      const x = d.comparison;
      text = ["<b>📊 مقایسه با دوره قبل</b>",
        `محتوا: ${sign(x.content)}`, `انتشار: ${sign(x.publications)}`, `تحقق تقویم: ${sign(x.calendar_achievement, "٪")}`,
        `تحویل به‌موقع: ${sign(x.on_time_rate, "٪")}`, `کیفیت: ${sign(x.quality)}`, `تأخیرها: ${sign(x.delays)}`, `مشارکت در گزارش: ${sign(x.participation, "٪")}`].join("\n");
      break;
    }
    default:
      return summaryView(id, d);
  }
  return { text: text.slice(0, 4000), keyboard: { inline_keyboard: [back] } };
}

/** Weekly report recipients: selected admins, or all admins when none are selected. */
export async function isWeeklyRecipient(db: Db, userId: string): Promise<boolean> {
  const [r] = await db.query<{ value: string[] }>(`select value from system_settings where key = 'weekly_report_admin_ids'`);
  const ids = Array.isArray(r?.value) ? r!.value : [];
  return ids.length === 0 || ids.includes(userId);
}

/** Generates (or reuses) the report for a date and returns its id. */
export async function ensureWeekly(db: Db, date: string, now: Date): Promise<{ id: string; data: ReportData }> {
  const { from, to } = await weeklyPeriod(db, date);
  const [existing] = await db.query<{ id: string; data: ReportData; generated_at: string }>(
    `select id, data, generated_at from weekly_reports where period_from = $1::date and period_to = $2::date`, [from, to]);
  if (existing && now.getTime() - new Date(existing.generated_at).getTime() < 6 * 3600_000) return existing;
  const data = await buildReport(db, "weekly", from, to, now);
  return { id: await storeWeekly(db, data, null), data };
}

export async function ensureMonthly(db: Db, date: string, now: Date): Promise<{ id: string; data: ReportData }> {
  const p = previousMonthPeriod(date);
  const [existing] = await db.query<{ id: string; data: ReportData; generated_at: string }>(
    `select id, data, generated_at from monthly_reports where jalali_year = $1 and jalali_month = $2`, [p.jy, p.jm]);
  if (existing && now.getTime() - new Date(existing.generated_at).getTime() < 6 * 3600_000) return existing;
  const data = await buildReport(db, "monthly", p.from, p.to, now);
  return { id: await storeMonthly(db, data, p.jy, p.jm), data };
}


