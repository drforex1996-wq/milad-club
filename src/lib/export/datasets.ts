/** Export datasets (spec 38). Each returns sheets built from the selected filters. */
import { taskStatusLabel } from "../calendar/validation";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { computePeriod, memberKpis, type PeriodKpis } from "../kpi/period";
import { publicationSlots, pubLabel, PUB_REASONS } from "../repo/publication";
import { BLOCKER_CATEGORIES } from "../repo/tasks";
import type { Cell, Sheet } from "./xlsx";

export const EXPORT_TYPES = [
  { value: "daily", label: "عملکرد روزانه" },
  { value: "weekly", label: "عملکرد هفتگی" },
  { value: "monthly", label: "عملکرد ماهانه" },
  { value: "individual", label: "عملکرد فردی" },
  { value: "campaign", label: "عملکرد کمپین" },
  { value: "platform", label: "عملکرد پلتفرم" },
  { value: "publication", label: "وضعیت انتشار" },
  { value: "delays", label: "تأخیرها" },
  { value: "quality", label: "امتیاز کیفیت" },
  { value: "approvals", label: "تأییدهای مدیریتی" },
] as const;
export type ExportType = (typeof EXPORT_TYPES)[number]["value"];

export interface ExportFilters { from: string; to: string; userId?: string; campaignId?: string; platformId?: string }

const pctCell = (v: number | null): Cell => (v === null ? "—" : v);

function summarySheet(k: PeriodKpis): Sheet {
  return {
    name: "خلاصه",
    rows: [
      ["شاخص", "مقدار", "تعریف"],
      ["بازه", `${k.from} تا ${k.to}`, "تاریخ‌ها به وقت تهران"],
      ["اعضای فعال", k.team.active_members, ""],
      ["وظایف برنامه‌ریزی‌شده", k.tasks.planned, "ددلاین در بازه، بدون وظایف لغوشده"],
      ["وظایف تکمیل‌شده", k.tasks.completed, ""],
      ["وظایف عقب‌افتاده", k.tasks.overdue_open, "ددلاین گذشته و باز"],
      ["نرخ تحویل به‌موقع (٪)", pctCell(k.tasks.on_time_rate), "تکمیل‌شده تا ددلاین ÷ وظایف سررسیدشده"],
      ["محتوای یکتا", k.content.planned_unique, ""],
      ["انتشار برنامه‌ریزی‌شده", k.content.planned_slots, "محتوا × پلتفرم"],
      ["انتشار انجام‌شده", k.content.published_slots, "شامل با تأخیر"],
      ["انتشار با تأخیر", k.content.late_slots, ""],
      ["انتشار بدون گزارش", k.content.unreported_slots, "نه منتشرشده و نه منتشرنشده حساب می‌شود"],
      ["تحقق تقویم (٪)", pctCell(k.content.calendar_achievement), "انجام‌شده ÷ انتشارهای گزارش‌شده واجد شرایط"],
      ["گزارش خوداظهاری", k.content.self_reported, "ثبت توسط اعضا"],
      ["گزارش تأییدشده", k.content.verified, "ثبت توسط ادمین"],
      ["ثبت گزارش روزانه (٪)", pctCell(k.reporting.compliance), "گزارش‌های ثبت‌شده ÷ گزارش‌های مورد انتظار"],
      ["میانگین کیفیت", k.quality.avg ?? "—", "میانگین امتیازهای معتبر (بدون امتیاز ≠ صفر)"],
      ["تأییدهای انجام‌شده", k.management.decided, ""],
      ["درخواست اصلاح", k.management.changes_requested, ""],
      ["میانگین زمان تصمیم (دقیقه)", k.management.avg_decision_minutes ?? "—", "از ارسال برای تأیید تا تصمیم معتبر"],
      ["تأخیر قابل انتساب به فرد", k.delays.attributable, ""],
      ["تأخیر خارج از اختیار فرد", k.delays.external, "تأیید، وابستگی، مشکل فنی، منابع"],
    ],
  };
}

function platformSheet(k: PeriodKpis): Sheet {
  return { name: "پلتفرم‌ها", rows: [["پلتفرم", "برنامه‌ریزی‌شده", "منتشرشده", "با تأخیر", "منتشرنشده", "تغییر برنامه", "بدون برنامه", "بدون گزارش", "خارج از تقویم"],
    ...k.platforms.map((p) => [p.platform, p.planned, p.published, p.published_late, p.not_published, p.rescheduled, p.not_planned, p.unreported, p.off_calendar])] };
}

function memberSheet(k: PeriodKpis | { members: PeriodKpis["members"] }): Sheet {
  return { name: "اعضا", rows: [["عضو", "عنوان شغلی", "وظایف", "تکمیل‌شده", "به‌موقع (٪)", "محتوای تولیدشده", "تأییدشده", "اصلاحات", "کیفیت", "ثبت گزارش (٪)", "مشارکت صبحگاهی (٪)", "موانع", "تأخیر قابل انتساب", "تأخیر خارجی"],
    ...k.members.map((m) => [m.name, m.job_title, m.tasks_assigned, m.tasks_completed, pctCell(m.on_time_rate), m.content_produced, m.content_approved, m.corrections, m.avg_quality ?? "—", pctCell(m.reporting_rate), pctCell(m.participation_rate), m.blockers, m.attributable_delays, m.external_delays])] };
}

async function lateTasksSheet(db: Db, f: ExportFilters, now: Date): Promise<Sheet> {
  const rows = await db.query<{ title: string; assignee: string | null; deadline: string; completed_at: string | null; status: string; external: boolean; blocker: string | null; delay_reason: string | null }>(
    `select t.title, u.full_name as assignee, t.deadline::text as deadline, t.completed_at::text as completed_at, t.status, t.delay_reason,
            exists (select 1 from blockers b where b.task_id = t.id and b.category in ('approval', 'dependency', 'technical', 'resources')) as external,
            (select string_agg(distinct b.category, ',') from blockers b where b.task_id = t.id) as blocker
       from tasks t left join users u on u.id = t.assignee_id
      where t.deleted_at is null and t.recurrence is null and t.status <> 'cancelled' and t.deadline is not null
        and (t.deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date
        and ((t.status = 'completed' and t.completed_at > t.deadline) or (t.status <> 'completed' and t.deadline < $3::timestamptz))
        and ($4::uuid is null or t.assignee_id = $4)
      order by t.deadline`, [f.from, f.to, now.toISOString(), f.userId ?? null]);
  const label = (c: string | null) => (c ? c.split(",").map((x) => BLOCKER_CATEGORIES.find((b) => b.value === x)?.label ?? x).join("، ") : "");
  return { name: "تأخیرها", rows: [["وظیفه", "مسئول", "ددلاین", "تکمیل", "وضعیت", "نوع تأخیر", "موانع ثبت‌شده", "علت تأخیر"],
    ...rows.map((r) => [r.title, r.assignee, r.deadline, r.completed_at, taskStatusLabel(r.status), r.external ? "خارج از اختیار فرد" : "قابل انتساب", label(r.blocker), r.delay_reason])] };
}

export async function buildExport(db: Db, type: ExportType, f: ExportFilters, now = new Date()): Promise<{ title: string; sheets: Sheet[] }> {
  const title = `${EXPORT_TYPES.find((t) => t.value === type)?.label ?? type} ${f.from}${f.to !== f.from ? `_${f.to}` : ""}`;
  switch (type) {
    case "daily":
    case "weekly":
    case "monthly": {
      const k = await computePeriod(db, f.from, f.to, now);
      return { title, sheets: [summarySheet(k), platformSheet(k), memberSheet(k), await lateTasksSheet(db, f, now)] };
    }
    case "individual": {
      if (!f.userId) throw new DomainError("عضو را انتخاب کنید.");
      const members = await memberKpis(db, f.from, f.to, now, f.userId);
      const tasks = await db.query<{ title: string; status: string; deadline: string | null; completed_at: string | null; progress: number }>(
        `select title, status, deadline::text as deadline, completed_at::text as completed_at, progress from tasks
          where deleted_at is null and recurrence is null and (assignee_id = $1 or exists (select 1 from task_collaborators c where c.task_id = tasks.id and c.user_id = $1))
            and ((deadline at time zone 'Asia/Tehran')::date between $2::date and $3::date or (created_at at time zone 'Asia/Tehran')::date between $2::date and $3::date)
          order by deadline nulls last`, [f.userId, f.from, f.to]);
      return { title, sheets: [memberSheet({ members }), { name: "وظایف", rows: [["وظیفه", "وضعیت", "پیشرفت", "ددلاین", "تکمیل"], ...tasks.map((t) => [t.title, taskStatusLabel(t.status), t.progress, t.deadline, t.completed_at])] }, await lateTasksSheet(db, f, now)] };
    }
    case "campaign": {
      if (!f.campaignId) throw new DomainError("کمپین را انتخاب کنید.");
      const slots = await db.query<{ title: string; publish_date: string; platform: string; status: string | null; post_url: string | null; stage: string }>(
        `select c.title, c.publish_date::text as publish_date, p.name as platform, pr.status, pr.post_url, ws.name as stage
           from content_items c join workflow_stages ws on ws.key = c.stage join content_platforms x on x.content_id = c.id join platforms p on p.id = x.platform_id
           left join publication_records pr on pr.content_id = c.id and pr.platform_id = p.id
          where c.campaign_id = $1 and c.deleted_at is null order by c.publish_date`, [f.campaignId]);
      const tasks = await db.query<{ title: string; assignee: string | null; status: string; deadline: string | null }>(
        `select t.title, u.full_name as assignee, t.status, t.deadline::text as deadline from tasks t left join users u on u.id = t.assignee_id where t.campaign_id = $1 and t.deleted_at is null order by t.deadline`, [f.campaignId]);
      return { title, sheets: [
        { name: "محتوا و انتشار", rows: [["محتوا", "تاریخ", "پلتفرم", "مرحله", "وضعیت انتشار", "لینک"], ...slots.map((s) => [s.title, s.publish_date, s.platform, s.stage, pubLabel(s.status), s.post_url])] },
        { name: "وظایف", rows: [["وظیفه", "مسئول", "وضعیت", "ددلاین"], ...tasks.map((t) => [t.title, t.assignee, taskStatusLabel(t.status), t.deadline])] },
      ] };
    }
    case "platform": {
      const k = await computePeriod(db, f.from, f.to, now);
      return { title, sheets: [platformSheet(k)] };
    }
    case "publication": {
      const slots = await publicationSlots(db, f.from, f.to, { platformId: f.platformId });
      return { title, sheets: [{ name: "وضعیت انتشار", rows: [["تاریخ", "ساعت", "محتوا", "پلتفرم", "مسئول انتشار", "وضعیت", "دلیل", "لینک", "ثبت‌کننده"],
        ...slots.map((s) => [s.publish_date, s.publish_time, s.title, s.platform, s.publisher, pubLabel(s.status), PUB_REASONS.find((r) => r.value === s.reason)?.label ?? "", s.post_url, s.reported_by_name])] }] };
    }
    case "delays":
      return { title, sheets: [await lateTasksSheet(db, f, now)] };
    case "quality": {
      const rows = await db.query<{ title: string; publish_date: string; version_no: number | null; evaluator: string; score: number; mode: string; criteria: Record<string, number>; comment: string | null }>(
        `select c.title, c.publish_date::text as publish_date, v.version_no, u.full_name as evaluator, s.score::float8 as score, s.mode, s.criteria, s.comment
           from quality_scores s join content_items c on c.id = s.content_id join users u on u.id = s.evaluator_id left join content_versions v on v.id = s.version_id
          where c.publish_date between $1::date and $2::date order by c.publish_date`, [f.from, f.to]);
      return { title, sheets: [{ name: "امتیازها", rows: [["محتوا", "تاریخ", "نسخه", "ارزیاب", "امتیاز", "نوع", "معیارها", "توضیح"],
        ...rows.map((r) => [r.title, r.publish_date, r.version_no, r.evaluator, r.score, r.mode === "criteria" ? "چندمعیاره" : "کلی", Object.entries(r.criteria ?? {}).map(([k, v]) => `${k}:${v}`).join(" "), r.comment])] }] };
    }
    case "approvals": {
      const rows = await db.query<{ title: string; version_no: number; submitter: string; requested_at: string; decided_at: string | null; decision: string | null; decided_by: string | null; minutes: number | null }>(
        `select c.title, v.version_no, su.full_name as submitter, r.requested_at::text as requested_at, r.decided_at::text as decided_at, v.status as decision, du.full_name as decided_by,
                round((extract(epoch from (r.decided_at - r.requested_at)) / 60)::numeric)::float8 as minutes
           from approval_requests r join content_versions v on v.id = r.version_id join content_items c on c.id = r.content_id
           join users su on su.id = v.submitted_by left join users du on du.id = r.decided_by
          where (r.requested_at at time zone 'Asia/Tehran')::date between $1::date and $2::date order by r.requested_at`, [f.from, f.to]);
      const label: Record<string, string> = { approved: "تأیید", changes_requested: "درخواست اصلاح", rejected: "رد", submitted: "منتظر", superseded: "جایگزین‌شده" };
      return { title, sheets: [{ name: "تأییدها", rows: [["محتوا", "نسخه", "ارسال‌کننده", "زمان ارسال", "تصمیم", "تصمیم‌گیرنده", "زمان تصمیم", "مدت (دقیقه)"],
        ...rows.map((r) => [r.title, r.version_no, r.submitter, r.requested_at, label[r.decision ?? ""] ?? r.decision, r.decided_by, r.decided_at, r.minutes])] }] };
    }
  }
}
