/**
 * The data the AI is allowed to see: aggregated figures and the minimum
 * operational detail needed to answer management questions. No contact
 * details, Telegram ids, passwords, budgets or file ids are included.
 * Free text written by members (blockers, notes) is marked as untrusted.
 */
import { addDays, tehranNow, weekStart } from "../dates";
import type { Db } from "../db-types";
import { toJalaliString } from "../jalali";
import { computePeriod, type PeriodKpis } from "../kpi/period";
import { workload } from "../repo/workload";

const clip = (s: string | null | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n) || null;

/** Aggregates only; member names are kept because questions are about people's workload and support. */
export function summarise(k: PeriodKpis) {
  return {
    period: { from: k.from, to: k.to, from_jalali: toJalaliString(k.from), to_jalali: toJalaliString(k.to) },
    tasks: k.tasks,
    content: {
      planned_items: k.content.planned_unique, planned_publications: k.content.planned_slots, published_publications: k.content.published_slots,
      late_publications: k.content.late_slots, reported_eligible_publications: k.content.eligible_slots, unreported_publications: k.content.unreported_slots,
      calendar_achievement_pct: k.content.calendar_achievement, off_calendar_posts: k.content.off_calendar, produced: k.content.produced, ready: k.content.ready,
    },
    platforms: k.platforms.map((p) => ({ platform: p.platform, planned: p.planned, published: p.published, published_late: p.published_late, not_published: p.not_published, unreported: p.unreported, off_calendar: p.off_calendar })),
    daily_reporting: k.reporting,
    quality: k.quality,
    management: k.management,
    blockers: k.blockers,
    delays: k.delays,
    members: k.members.map((m) => ({
      name: m.name, job_title: m.job_title, tasks_due: m.tasks_due, tasks_on_time: m.tasks_on_time, on_time_rate_pct: m.on_time_rate,
      avg_quality: m.avg_quality, reporting_rate_pct: m.reporting_rate, attributable_delays: m.attributable_delays, external_delays: m.external_delays, blockers: m.blockers,
    })),
  };
}

export async function assistantContext(db: Db, now: Date) {
  const today = tehranNow(now).date;
  const ws = weekStart(today);
  const [thisWeek, lastWeek] = await Promise.all([computePeriod(db, ws, today, now), computePeriod(db, addDays(ws, -7), addDays(ws, -2), now)]);
  const overdue = await db.query<{ title: string; assignee: string | null; deadline: string; status: string; priority: string; blocker: string | null }>(
    `select t.title, u.full_name as assignee, (t.deadline at time zone 'Asia/Tehran')::date::text as deadline, t.status, t.priority,
            (select b.category from blockers b where b.task_id = t.id and b.status = 'open' order by b.created_at desc limit 1) as blocker
       from tasks t left join users u on u.id = t.assignee_id
      where t.deleted_at is null and t.status not in ('completed', 'cancelled') and t.deadline < $1::timestamptz
      order by t.deadline limit 30`, [now.toISOString()]);
  const approvals = await db.query<{ content: string; version: number; requested_at: string; approver: string | null; publish_date: string }>(
    `select c.title as content, v.version_no as version, (r.requested_at at time zone 'Asia/Tehran')::text as requested_at,
            a.full_name as approver, c.publish_date::text as publish_date
       from approval_requests r join content_items c on c.id = r.content_id join content_versions v on v.id = r.version_id
       left join users a on a.id = c.approver_id
      where r.status = 'open' and c.deleted_at is null order by r.requested_at limit 30`);
  const upcoming = await db.query<{ title: string; publish_date: string; stage: string; approval_status: string; platforms: string | null; producer: string | null; ready: boolean }>(
    `select c.title, c.publish_date::text as publish_date, ws.name as stage, c.approval_status,
            (select string_agg(p.name, '، ') from content_platforms cp join platforms p on p.id = cp.platform_id where cp.content_id = c.id) as platforms,
            u.full_name as producer,
            ws.sort_order >= coalesce((select sort_order from workflow_stages where is_publication and is_active order by sort_order limit 1), 999) as ready
       from content_items c join workflow_stages ws on ws.key = c.stage left join users u on u.id = c.producer_id
      where c.deleted_at is null and c.status = 'active' and c.publish_date between $1::date and $2::date
      order by c.publish_date, c.publish_time nulls last limit 40`, [today, addDays(today, 2)]);
  const blockers = await db.query<{ member: string; category: string; description: string | null; task: string | null; opened: string }>(
    `select u.full_name as member, b.category, b.description, t.title as task, (b.created_at at time zone 'Asia/Tehran')::date::text as opened
       from blockers b join users u on u.id = b.user_id left join tasks t on t.id = b.task_id
      where b.status = 'open' order by b.created_at desc limit 20`);
  const load = await workload(db, now);
  return {
    generated_at_tehran: `${today} ${tehranNow(now).time}`,
    today: { date: today, jalali: toJalaliString(today) },
    this_week_so_far: summarise(thisWeek),
    last_week: summarise(lastWeek),
    overdue_tasks: overdue,
    open_approval_requests: approvals,
    content_today_to_day_after_tomorrow: upcoming,
    open_blockers_untrusted_text: blockers.map((b) => ({ ...b, description: clip(b.description, 200) })),
    workload_estimates: load.map((w) => ({
      name: w.full_name, open_tasks: w.open_tasks, overdue: w.overdue, estimated_hours_next_7_days: w.estimated_hours,
      capacity_hours_next_7_days: w.horizon_capacity, load_pct: w.load_pct, unestimated_tasks: w.unestimated, waiting_on_dependency: w.waiting_on_dependency,
    })),
    notes: [
      "calendar_achievement_pct = published ÷ reported eligible publications; unreported publications are excluded and listed separately.",
      "null means there was no data (zero denominator), not 0%.",
      "workload figures are estimates for planning, not performance.",
    ],
  };
}
