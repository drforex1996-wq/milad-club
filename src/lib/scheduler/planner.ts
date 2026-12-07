/**
 * Planner: turns schedules into queued jobs. It runs every tick and only
 * creates jobs that are due *now* (inside the catch-up window), so a
 * changed time, a disabled feature or a deactivated member takes effect
 * on the next tick without re-planning. Dedupe keys make it idempotent.
 */
import { minutesOf, tehranInstant, tehranNow } from "../dates";
import type { Db } from "../db-types";
import { templatesForMember } from "../repo/reports";
import { occursOn, parseRecurrence } from "../tasks/recurrence";
import { enqueue, enqueueText, renderTemplate } from "../repo/notifications";

const MEMBER_SCHEDULES = ["daily_warmup", "midday_check", "daily_checkout"] as const;

export async function planMemberSchedules(db: Db, now: Date): Promise<number> {
  const { date, minutes } = tehranNow(now);
  let created = 0;
  for (const key of MEMBER_SCHEDULES) {
    const rows = await db.query(
      `insert into notification_jobs (kind, user_id, feature_key, dedupe_key, payload, run_at)
       select 'schedule.' || s.key, u.id, s.feature_key, s.key || ':' || u.id || ':' || $2, jsonb_build_object('date', $2::text), $3::timestamptz
         from users u
         join notification_schedules s on s.key = $1
         join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null and not t.is_blocked
        where u.deleted_at is null and u.status = 'active'
          and member_schedule_applies(s.key, u.id, $2::date)
          and $4::int >= extract(epoch from effective_schedule_time(s.key, u.id))::int / 60
          and $4::int < extract(epoch from effective_schedule_time(s.key, u.id))::int / 60 + s.catch_up_minutes
       on conflict (dedupe_key) do nothing
       returning id`,
      [key, date, now.toISOString(), minutes]);
    created += rows.length;
  }
  return created;
}

/** Custom report forms with their own send time. */
export async function planCustomReports(db: Db, now: Date): Promise<number> {
  const { date, minutes } = tehranNow(now);
  const templates = await db.query<{ id: string; send_time: string | null }>(
    `select id, to_char(send_time, 'HH24:MI') as send_time from report_templates
      where kind = 'custom' and is_active and deleted_at is null and send_time is not null`);
  if (!templates.length) return 0;
  const holiday = await db.query(`select 1 from holidays where holiday_date = $1::date`, [date]);
  if (holiday.length) return 0;
  const members = await db.query<{ id: string }>(
    `select u.id from users u join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null and not t.is_blocked
      where u.status = 'active' and u.deleted_at is null`);
  let created = 0;
  for (const t of templates) {
    const start = minutesOf(t.send_time!);
    if (minutes < start || minutes >= start + 180) continue;
    for (const m of members) {
      const applies = (await templatesForMember(db, m.id, date, "custom")).some((x) => x.id === t.id);
      if (!applies) continue;
      if (await enqueue(db, { kind: "report.custom", userId: m.id, featureKey: "interactive_reporting", dedupeKey: `report:${t.id}:${m.id}:${date}`, payload: { date, template_id: t.id }, runAt: now })) created++;
    }
  }
  return created;
}

/** Daily and weekly reports for admins. */
export async function planAdminSchedules(db: Db, now: Date): Promise<number> {
  const { date, minutes, dow } = tehranNow(now);
  const rows = await db.query(
    `insert into notification_jobs (kind, user_id, feature_key, dedupe_key, payload, run_at)
     select 'schedule.' || s.key, u.id, s.feature_key, s.key || ':' || u.id || ':' || $1, jsonb_build_object('date', $1::text), $2::timestamptz
       from notification_schedules s
       cross join users u
       join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null and not t.is_blocked
      where s.audience = 'admins' and s.is_active and s.key <> 'monthly_report'
        and (s.active_from is null or $1::date >= s.active_from) and (s.active_until is null or $1::date <= s.active_until)
        and $4::smallint = any (coalesce(s.days, '{0,1,2,3,4,5,6}'::smallint[]))
        and $3::int >= extract(epoch from s.default_time)::int / 60
        and $3::int < extract(epoch from s.default_time)::int / 60 + s.catch_up_minutes
        and u.role = 'ADMIN' and u.status = 'active' and u.deleted_at is null
        and feature_enabled_for(s.feature_key, u.id)
     on conflict (dedupe_key) do nothing
     returning id`,
    [date, now.toISOString(), minutes, dow]);
  return rows.length;
}

/** Warm-up and report reminders, at most `reminder_count` each, during working hours. */
export async function planReminders(db: Db, now: Date): Promise<number> {
  const { date, minutes } = tehranNow(now);
  let created = 0;
  const warmups = await db.query<{ user_id: string; n: number }>(
    `update warmup_deliveries w set reminders_sent = reminders_sent + 1
       from notification_schedules s, users u
      where s.key = 'daily_warmup' and u.id = w.user_id and w.warmup_date = $1::date and w.acknowledged_at is null
        and w.reminders_sent < s.reminder_count
        and w.sent_at + make_interval(mins => s.reminder_interval_minutes * (w.reminders_sent + 1)) <= $2::timestamptz
        and $3::int < extract(epoch from u.work_end)::int / 60
     returning w.user_id, w.reminders_sent as n`,
    [date, now.toISOString(), minutes]);
  for (const w of warmups) {
    if (await enqueue(db, { kind: "reminder.warmup", userId: w.user_id, featureKey: "daily_warmup", dedupeKey: `warmup_reminder:${w.user_id}:${date}:${w.n}`, payload: { date }, runAt: now })) created++;
  }
  const reports = await db.query<{ id: string; user_id: string; n: number; feature_key: string }>(
    `update daily_reports d set reminders_sent = reminders_sent + 1
       from report_templates t, users u
      where t.id = d.template_id and u.id = d.user_id and d.report_date = $1::date and d.status in ('pending', 'in_progress')
        and d.reminders_sent < t.reminder_count
        and d.created_at + make_interval(mins => t.reminder_interval_minutes * (d.reminders_sent + 1)) <= $2::timestamptz
        and $3::int < extract(epoch from u.work_end)::int / 60 + 120
     returning d.id, d.user_id, d.reminders_sent as n, t.feature_key`,
    [date, now.toISOString(), minutes]);
  for (const r of reports) {
    if (await enqueue(db, { kind: "reminder.report", userId: r.user_id, featureKey: r.feature_key, dedupeKey: `report_reminder:${r.id}:${r.n}`, payload: { report_id: r.id }, runAt: now })) created++;
  }
  // Reports from before yesterday can no longer be filled.
  await db.query(`update daily_reports set status = 'expired' where status in ('pending', 'in_progress') and report_date < $1::date - 1`, [date]);
  return created;
}

/** Creates today's occurrence of every recurring task. */
export async function planRecurringTasks(db: Db, now: Date): Promise<number> {
  const { date } = tehranNow(now);
  const templates = await db.query<{ id: string; title: string; description: string | null; assignee_id: string | null; priority: string; start_date: string | null;
    recurrence: unknown; content_id: string | null; campaign_id: string | null; approver_id: string | null; estimated_hours: number | null; work_days: number[] | null }>(
    `select t.id, t.title, t.description, t.assignee_id, t.priority, t.start_date::text as start_date, t.recurrence, t.content_id, t.campaign_id,
            t.approver_id, t.estimated_hours::float8 as estimated_hours, u.work_days
       from tasks t left join users u on u.id = t.assignee_id
      where t.recurrence is not null and t.deleted_at is null and t.status <> 'cancelled'`);
  let created = 0;
  for (const t of templates) {
    const rule = parseRecurrence(t.recurrence);
    if (!rule || !occursOn(rule, date, t.start_date, t.work_days ?? undefined)) continue;
    const holiday = await db.query(`select 1 from holidays where holiday_date = $1::date`, [date]);
    if (holiday.length && rule.freq === "daily") continue;
    const deadline = tehranInstant(date, rule.deadline_time ?? "18:00").toISOString();
    const rows = await db.query<{ id: string }>(
      `insert into tasks (title, description, assignee_id, priority, start_date, deadline, content_id, campaign_id, approver_id, estimated_hours,
                          recurrence_parent_id, occurrence_date)
       values ($1, $2, $3, $4, $5::date, $6::timestamptz, $7, $8, $9, $10, $11, $5::date)
       on conflict (recurrence_parent_id, occurrence_date) where recurrence_parent_id is not null do nothing returning id`,
      [t.title, t.description, t.assignee_id, t.priority, date, deadline, t.content_id, t.campaign_id, t.approver_id, t.estimated_hours, t.id]);
    if (rows.length) {
      created++;
      if (t.assignee_id) {
        const text = await renderTemplate(db, "task.assigned", { task: t.title, deadline: "" });
        await enqueueText(db, t.assignee_id, text, `task_assigned:${rows[0].id}:${t.assignee_id}`, { featureKey: "task_management", kind: "task.assigned", runAt: now });
      }
    }
  }
  return created;
}
