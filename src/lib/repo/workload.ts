/**
 * Workload management (spec 25). Estimated capacity is a planning figure:
 * it shows possible overload, it is never a performance measure.
 */
import { addDays, tehranInstant, tehranNow } from "../dates";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { escapeHtml as esc } from "../telegram/texts";
import { writeAudit } from "./audit";
import { enqueueText } from "./notifications";

export type LoadState = "over" | "high" | "ok" | "unknown";

export interface WorkloadRow {
  user_id: string;
  full_name: string;
  job_title: string | null;
  capacity_hours: number | null;
  /** Capacity scaled to the horizon (weekly capacity × days / 7). */
  horizon_capacity: number | null;
  open_tasks: number;
  due_in_horizon: number;
  estimated_hours: number;
  unestimated: number;
  urgent: number;
  high: number;
  overdue: number;
  waiting_on_dependency: number;
  open_blockers: number;
  load_pct: number | null;
  state: LoadState;
}

/**
 * Open (not completed/cancelled) tasks due within the horizon, overdue
 * ones included, plus tasks without a deadline. Load = estimated hours ÷
 * capacity for the horizon. With no capacity set, or no estimates at all,
 * the state is "unknown" instead of a guessed number.
 */
export async function workload(db: Db, now = new Date(), horizonDays = 7): Promise<WorkloadRow[]> {
  const today = tehranNow(now).date;
  const end = tehranInstant(addDays(today, horizonDays), "00:00").toISOString();
  const rows = await db.query<Omit<WorkloadRow, "horizon_capacity" | "load_pct" | "state">>(
    `with open_t as (
       select t.* from tasks t
        where t.deleted_at is null and t.status not in ('completed', 'cancelled') and t.recurrence is null and t.assignee_id is not null
     )
     select u.id as user_id, u.full_name, jt.title as job_title, u.weekly_capacity_hours::float8 as capacity_hours,
            (select count(*)::int from open_t where assignee_id = u.id) as open_tasks,
            (select count(*)::int from open_t where assignee_id = u.id and (deadline is null or deadline < $2::timestamptz)) as due_in_horizon,
            coalesce((select sum(estimated_hours)::float8 from open_t where assignee_id = u.id and (deadline is null or deadline < $2::timestamptz)), 0) as estimated_hours,
            (select count(*)::int from open_t where assignee_id = u.id and estimated_hours is null and (deadline is null or deadline < $2::timestamptz)) as unestimated,
            (select count(*)::int from open_t where assignee_id = u.id and priority = 'urgent') as urgent,
            (select count(*)::int from open_t where assignee_id = u.id and priority = 'high') as high,
            (select count(*)::int from open_t where assignee_id = u.id and deadline < $1::timestamptz) as overdue,
            (select count(distinct o.id)::int from open_t o join task_dependencies td on td.task_id = o.id join tasks d on d.id = td.depends_on_task_id
              where o.assignee_id = u.id and d.status not in ('completed', 'cancelled')) as waiting_on_dependency,
            (select count(*)::int from blockers b where b.user_id = u.id and b.status = 'open') as open_blockers
       from users u left join job_titles jt on jt.id = u.job_title_id
      where u.deleted_at is null and u.status = 'active'
      order by u.full_name`, [now.toISOString(), end]);
  return rows.map((r) => {
    const horizonCapacity = r.capacity_hours != null ? Math.round((r.capacity_hours * horizonDays / 7) * 10) / 10 : null;
    const hasEstimates = r.estimated_hours > 0;
    const load = horizonCapacity && hasEstimates ? Math.round((r.estimated_hours / horizonCapacity) * 100) : null;
    const state: LoadState = load == null ? (horizonCapacity === 0 && hasEstimates ? "over" : "unknown") : load > 100 ? "over" : load >= 85 ? "high" : "ok";
    return { ...r, horizon_capacity: horizonCapacity, load_pct: load, state };
  });
}

export async function setCapacity(db: Db, userId: string, hours: number | null, actorId: string): Promise<void> {
  if (hours != null && (!Number.isFinite(hours) || hours < 0 || hours > 168)) throw new DomainError("ظرفیت باید بین ۰ تا ۱۶۸ ساعت در هفته باشد.");
  const [before] = await db.query<{ v: number | null }>(`select weekly_capacity_hours::float8 as v from users where id = $1 and deleted_at is null`, [userId]);
  if (!before) throw new DomainError("عضو پیدا نشد.");
  await db.query(`update users set weekly_capacity_hours = $2 where id = $1`, [userId, hours]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "workload.capacity", entityType: "user", entityId: userId, previous: { weekly_capacity_hours: before.v }, next: { weekly_capacity_hours: hours } });
}

/** Moves an open task to another member (redistribution) and tells both. */
export async function reassignTask(db: Db, taskId: string, toUserId: string, actorId: string, reason: string | null): Promise<void> {
  const [t] = await db.query<{ title: string; assignee_id: string | null; status: string; deadline: string | null }>(
    `select title, assignee_id, status, deadline from tasks where id = $1 and deleted_at is null`, [taskId]);
  if (!t) throw new DomainError("وظیفه پیدا نشد.");
  if (t.status === "completed" || t.status === "cancelled") throw new DomainError("وظیفه بسته‌شده قابل بازتوزیع نیست.");
  if (t.assignee_id === toUserId) throw new DomainError("وظیفه همین حالا به این عضو سپرده شده است.");
  const [u] = await db.query<{ full_name: string }>(`select full_name from users where id = $1 and deleted_at is null and status = 'active'`, [toUserId]);
  if (!u) throw new DomainError("عضو مقصد فعال نیست.");
  await db.query(`update tasks set assignee_id = $2 where id = $1`, [taskId, toUserId]);
  await db.query(`delete from task_collaborators where task_id = $1 and user_id = $2`, [taskId, toUserId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "task.reassign", entityType: "task", entityId: taskId, previous: { assignee_id: t.assignee_id }, next: { assignee_id: toUserId }, reason });
  const stamp = Date.now();
  await enqueueText(db, toUserId, `🎯 وظیفه «${esc(t.title)}» به شما سپرده شد.${reason ? `\nتوضیح: ${esc(reason)}` : ""}`, `task:reassigned:${taskId}:${toUserId}:${stamp}`, { featureKey: "task_management", createdBy: actorId });
  if (t.assignee_id) {
    await enqueueText(db, t.assignee_id, `↪️ وظیفه «${esc(t.title)}» برای تقسیم بهتر کار به ${esc(u.full_name)} سپرده شد.`, `task:unassigned:${taskId}:${t.assignee_id}:${stamp}`, { featureKey: "task_management", createdBy: actorId });
  }
}
