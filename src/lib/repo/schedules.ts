import type { Db } from "../db-types";
import { isIsoDate } from "../dates";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

export interface ScheduleRow {
  key: string; name_fa: string; feature_key: string; audience: "members" | "admins"; default_time: string; days: number[] | null;
  reminder_count: number; reminder_interval_minutes: number; catch_up_minutes: number; active_from: string | null; active_until: string | null;
  is_active: boolean; overrides: { id: string; job_title_id: string; job_title: string; send_time: string | null; is_active: boolean }[];
}

export async function listSchedules(db: Db): Promise<ScheduleRow[]> {
  return db.query<ScheduleRow>(
    `select s.key, s.name_fa, s.feature_key, s.audience, to_char(s.default_time, 'HH24:MI') as default_time, s.days, s.reminder_count,
            s.reminder_interval_minutes, s.catch_up_minutes, s.active_from::text as active_from, s.active_until::text as active_until, s.is_active,
            coalesce((select json_agg(json_build_object('id', o.id, 'job_title_id', o.job_title_id, 'job_title', j.title,
                       'send_time', to_char(o.send_time, 'HH24:MI'), 'is_active', o.is_active) order by j.title)
                       from schedule_overrides o join job_titles j on j.id = o.job_title_id where o.schedule_key = s.key), '[]'::json) as overrides
       from notification_schedules s order by s.default_time`);
}

export interface ScheduleInput {
  defaultTime: string; days: number[] | null; reminderCount: number; reminderIntervalMinutes: number; catchUpMinutes: number;
  activeFrom: string | null; activeUntil: string | null; isActive: boolean;
}

export async function updateSchedule(db: Db, key: string, i: ScheduleInput, actorId: string): Promise<void> {
  if (i.activeFrom && !isIsoDate(i.activeFrom)) throw new DomainError("تاریخ شروع نامعتبر است.");
  if (i.activeUntil && !isIsoDate(i.activeUntil)) throw new DomainError("تاریخ پایان نامعتبر است.");
  if (i.activeFrom && i.activeUntil && i.activeUntil < i.activeFrom) throw new DomainError("تاریخ پایان باید بعد از شروع باشد.");
  if (i.days && (!i.days.length || i.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) throw new DomainError("روزهای ارسال نامعتبر است.");
  await db.tx(async (tx) => {
    const [before] = await tx.query(`select to_char(default_time, 'HH24:MI') as default_time, days, reminder_count, reminder_interval_minutes, catch_up_minutes, active_from, active_until, is_active from notification_schedules where key = $1`, [key]);
    if (!before) throw new DomainError("زمان‌بندی پیدا نشد.");
    await tx.query(
      `update notification_schedules set default_time = $2::time, days = $3::smallint[], reminder_count = $4, reminder_interval_minutes = $5,
              catch_up_minutes = $6, active_from = $7::date, active_until = $8::date, is_active = $9, updated_by = $10 where key = $1`,
      [key, i.defaultTime, i.days ? `{${i.days.join(",")}}` : null, i.reminderCount, i.reminderIntervalMinutes, i.catchUpMinutes, i.activeFrom, i.activeUntil, i.isActive, actorId]);
    // Jobs not yet sent for this schedule are re-planned with the new settings.
    await tx.query(`update notification_jobs set status = 'cancelled', skip_reason = 'schedule changed' where kind = $1 and status = 'pending' and run_at > now()`, [`schedule.${key}`]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "schedule.update", entityType: "schedule", entityId: key, previous: before, next: i });
  });
}

export async function upsertOverride(db: Db, key: string, jobTitleId: string, sendTime: string | null, isActive: boolean, actorId: string): Promise<void> {
  await db.query(
    `insert into schedule_overrides (schedule_key, job_title_id, send_time, is_active) values ($1, $2, $3::time, $4)
     on conflict (schedule_key, job_title_id) do update set send_time = excluded.send_time, is_active = excluded.is_active`,
    [key, jobTitleId, sendTime, isActive]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "schedule.override", entityType: "schedule", entityId: key, next: { job_title_id: jobTitleId, send_time: sendTime, is_active: isActive } });
}

export async function deleteOverride(db: Db, id: string, actorId: string): Promise<void> {
  const rows = await db.query<{ schedule_key: string }>(`delete from schedule_overrides where id = $1 returning schedule_key`, [id]);
  if (!rows.length) throw new DomainError("تنظیم پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "schedule.override_delete", entityType: "schedule", entityId: rows[0].schedule_key });
}

// ------------------------------------------------------------ holidays
export async function listHolidays(db: Db, fromDate: string): Promise<{ id: string; holiday_date: string; title: string }[]> {
  return db.query(`select id, holiday_date::text as holiday_date, title from holidays where holiday_date >= $1::date order by holiday_date`, [fromDate]);
}

export async function addHoliday(db: Db, date: string, title: string, actorId: string): Promise<void> {
  if (!isIsoDate(date)) throw new DomainError("تاریخ نامعتبر است.");
  const t = title.trim();
  if (t.length < 2 || t.length > 120) throw new DomainError("عنوان تعطیلی باید بین ۲ تا ۱۲۰ کاراکتر باشد.");
  await db.query(`insert into holidays (holiday_date, title, created_by) values ($1::date, $2, $3)
                  on conflict (holiday_date) do update set title = excluded.title`, [date, t, actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "holiday.add", entityType: "holiday", entityId: date, next: { title: t } });
}

export async function removeHoliday(db: Db, id: string, actorId: string): Promise<void> {
  const rows = await db.query<{ holiday_date: string }>(`delete from holidays where id = $1 returning holiday_date::text as holiday_date`, [id]);
  if (!rows.length) throw new DomainError("تعطیلی پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "holiday.remove", entityType: "holiday", entityId: rows[0].holiday_date });
}

// ---------------------------------------------------------- alert rules
export interface AlertRuleRow {
  key: string; name_fa: string; level: "info" | "warning" | "critical"; feature_key: string; recipients: string[]; threshold_minutes: number;
  repeat_count: number; repeat_interval_minutes: number; quiet_start: string; quiet_end: string; is_active: boolean;
}

export async function listAlertRules(db: Db): Promise<AlertRuleRow[]> {
  return db.query<AlertRuleRow>(
    `select key, name_fa, level, feature_key, recipients, threshold_minutes, repeat_count, repeat_interval_minutes,
            to_char(quiet_start, 'HH24:MI') as quiet_start, to_char(quiet_end, 'HH24:MI') as quiet_end, is_active
       from alert_rules order by key`);
}

export async function getAlertRule(db: Db, key: string): Promise<AlertRuleRow | null> {
  return (await listAlertRules(db)).find((r) => r.key === key) ?? null;
}

export const RECIPIENT_OPTIONS = [
  { value: "assignee", label: "مسئول" }, { value: "manager", label: "مدیر مستقیم" }, { value: "admins", label: "ادمین‌ها" },
  { value: "publisher", label: "مسئول انتشار" }, { value: "producer", label: "مسئول تولید" },
];

export async function updateAlertRule(db: Db, key: string, p: Omit<AlertRuleRow, "key" | "name_fa" | "feature_key">, actorId: string): Promise<void> {
  if (!["info", "warning", "critical"].includes(p.level)) throw new DomainError("سطح هشدار نامعتبر است.");
  if (!p.recipients.length || p.recipients.some((r) => !RECIPIENT_OPTIONS.some((o) => o.value === r))) throw new DomainError("گیرندگان را انتخاب کنید.");
  const before = await getAlertRule(db, key);
  if (!before) throw new DomainError("قاعده پیدا نشد.");
  await db.query(
    `update alert_rules set level = $2, recipients = $3::text[], threshold_minutes = $4, repeat_count = $5, repeat_interval_minutes = $6,
            quiet_start = $7::time, quiet_end = $8::time, is_active = $9, updated_by = $10 where key = $1`,
    [key, p.level, `{${p.recipients.join(",")}}`, p.threshold_minutes, p.repeat_count, p.repeat_interval_minutes, p.quiet_start, p.quiet_end, p.is_active, actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "alert_rule.update", entityType: "alert_rule", entityId: key, previous: before, next: p });
}
