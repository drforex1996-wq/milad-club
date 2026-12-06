import type { TaskInput, TaskStatus } from "../calendar/validation";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { parseRecurrence } from "../tasks/recurrence";
import { diff, writeAudit } from "./audit";
import { enqueueText, renderTemplate } from "./notifications";
import { uuidArray } from "./sql-values";

export interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  assignee_id: string | null;
  assignee: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  start_date: string | null;
  deadline: string | Date | null;
  status: TaskStatus;
  progress: number;
  parent_id: string | null;
  parent_title: string | null;
  content_id: string | null;
  content_title: string | null;
  campaign_id: string | null;
  approver_id: string | null;
  file_ref: string | null;
  notes: string | null;
  delay_reason: string | null;
  estimated_hours: number | null;
  completed_at: string | Date | null;
  recurrence: Record<string, unknown> | null;
  recurrence_parent_id: string | null;
  overdue: boolean;
  collaborator_ids: string[];
  depends_on: { id: string; title: string; status: string }[];
  subtask_count: number;
}

const SELECT = `
  select t.id, t.title, t.description, t.assignee_id, a.full_name as assignee, t.priority, t.start_date::text as start_date,
         t.deadline, t.status, t.progress, t.parent_id, p.title as parent_title, t.content_id, c.title as content_title,
         t.campaign_id, t.approver_id, t.file_ref, t.notes, t.delay_reason, t.estimated_hours::float8 as estimated_hours, t.completed_at,
         t.recurrence, t.recurrence_parent_id,
         (t.deadline is not null and t.deadline < $NOW::timestamptz and t.status not in ('completed', 'cancelled')) as overdue,
         coalesce((select array_agg(tc.user_id::text) from task_collaborators tc where tc.task_id = t.id), '{}') as collaborator_ids,
         coalesce((select json_agg(json_build_object('id', d.id, 'title', d.title, 'status', d.status))
                     from task_dependencies td join tasks d on d.id = td.depends_on_task_id where td.task_id = t.id), '[]'::json) as depends_on,
         (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null) as subtask_count
    from tasks t
    left join users a on a.id = t.assignee_id
    left join tasks p on p.id = t.parent_id
    left join content_items c on c.id = t.content_id`;

function sel(nowParam: number) {
  return SELECT.replace("$NOW", `$${nowParam}`);
}

export interface TaskFilters {
  assigneeId?: string;
  status?: TaskStatus | "open" | "overdue";
  q?: string;
  contentId?: string;
  campaignId?: string;
  includeTemplates?: boolean;
  limit?: number;
}

export async function listTasks(db: Db, f: TaskFilters = {}, now = new Date()): Promise<TaskRow[]> {
  return db.query<TaskRow>(
    `${sel(1)}
      where t.deleted_at is null
        and ($2::uuid is null or t.assignee_id = $2 or exists (select 1 from task_collaborators x where x.task_id = t.id and x.user_id = $2))
        and ($3::text is null
             or ($3 = 'open' and t.status not in ('completed', 'cancelled'))
             or ($3 = 'overdue' and t.deadline < $1::timestamptz and t.status not in ('completed', 'cancelled'))
             or t.status = $3)
        and ($4::text is null or lower(t.title) like '%' || lower($4) || '%')
        and ($5::uuid is null or t.content_id = $5)
        and ($6::uuid is null or t.campaign_id = $6)
        and ($7 or t.recurrence is null)
      order by (t.status in ('completed', 'cancelled')), t.deadline nulls last, t.priority desc, t.created_at
      limit ${Math.min(f.limit ?? 300, 1000)}`,
    [now.toISOString(), f.assigneeId ?? null, f.status ?? null, f.q ?? null, f.contentId ?? null, f.campaignId ?? null, f.includeTemplates ?? true],
  );
}

export async function getTask(db: Db, id: string, now = new Date()): Promise<TaskRow | null> {
  const [row] = await db.query<TaskRow>(`${sel(2)} where t.id = $1 and t.deleted_at is null`, [id, now.toISOString()]);
  return row ?? null;
}

async function checkRefs(db: Db, id: string | null, i: TaskInput) {
  const people = [i.assigneeId, i.approverId, ...i.collaboratorIds].filter(Boolean) as string[];
  if (people.length) {
    const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from users where id = any($1::uuid[]) and deleted_at is null`, [uuidArray([...new Set(people)])]);
    if (n !== new Set(people).size) throw new DomainError("یکی از افراد انتخاب‌شده وجود ندارد.");
  }
  if (i.parentId) {
    const [p] = await db.query(`select 1 from tasks where id = $1 and deleted_at is null`, [i.parentId]);
    if (!p) throw new DomainError("وظیفه والد وجود ندارد.");
    if (id) {
      const cycle = await db.query(
        `with recursive up(id, depth) as (select $1::uuid, 0 union all select t.parent_id, u.depth + 1 from up u join tasks t on t.id = u.id where t.parent_id is not null and u.depth < 50)
         select 1 from up where id = $2::uuid`, [i.parentId, id]);
      if (cycle.length) throw new DomainError("این انتخاب باعث چرخه در زیرمجموعه‌ها می‌شود.");
    }
  }
  if (i.dependsOn.length && id) {
    const cycle = await db.query(
      `with recursive dep(id, depth) as (select unnest($1::uuid[]), 0
         union all select td.depends_on_task_id, d.depth + 1 from dep d join task_dependencies td on td.task_id = d.id where d.depth < 50)
       select 1 from dep where id = $2::uuid limit 1`, [uuidArray(i.dependsOn), id]);
    if (cycle.length) throw new DomainError("وابستگی‌ها چرخه ایجاد می‌کنند.");
  }
  if (i.recurrence && !parseRecurrence(i.recurrence)) throw new DomainError("قاعده تکرار نامعتبر است.");
}

function snap(i: TaskInput) {
  return {
    title: i.title, description: i.description, assignee_id: i.assigneeId, priority: i.priority, start_date: i.startDate,
    deadline: i.deadline ? new Date(i.deadline).toISOString() : null, status: i.status, progress: i.progress, parent_id: i.parentId,
    content_id: i.contentId, campaign_id: i.campaignId, approver_id: i.approverId, collaborator_ids: [...i.collaboratorIds].sort(),
    depends_on: [...i.dependsOn].sort(), estimated_hours: i.estimatedHours, recurrence: (i.recurrence ? parseRecurrence(i.recurrence) : null) as Record<string, unknown> | null,
  };
}

function rowSnap(t: TaskRow) {
  return {
    title: t.title, description: t.description, assignee_id: t.assignee_id, priority: t.priority, start_date: t.start_date,
    deadline: t.deadline ? new Date(t.deadline).toISOString() : null, status: t.status, progress: t.progress, parent_id: t.parent_id,
    content_id: t.content_id, campaign_id: t.campaign_id, approver_id: t.approver_id, collaborator_ids: [...t.collaborator_ids].sort(),
    depends_on: t.depends_on.map((d) => d.id).sort(), estimated_hours: t.estimated_hours, recurrence: t.recurrence,
  };
}

async function saveRelations(db: Db, id: string, i: TaskInput) {
  await db.query(`delete from task_collaborators where task_id = $1`, [id]);
  const collab = i.collaboratorIds.filter((c) => c !== i.assigneeId);
  if (collab.length) await db.query(`insert into task_collaborators (task_id, user_id) select $1, unnest($2::uuid[])`, [id, uuidArray(collab)]);
  await db.query(`delete from task_dependencies where task_id = $1`, [id]);
  if (i.dependsOn.length) await db.query(`insert into task_dependencies (task_id, depends_on_task_id) select $1, unnest($2::uuid[])`, [id, uuidArray(i.dependsOn)]);
}

async function notifyAssigned(db: Db, taskId: string, assigneeId: string, title: string, deadline: string | null) {
  const dl = deadline ? `\nددلاین: ${new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", dateStyle: "medium", timeStyle: "short" }).format(new Date(deadline))}` : "";
  const text = await renderTemplate(db, "task.assigned", { task: title, deadline: "" }) + dl;
  await enqueueText(db, assigneeId, text, `task_assigned:${taskId}:${assigneeId}`, { featureKey: "task_management", kind: "task.assigned" });
}

export async function createTask(db: Db, i: TaskInput, actorId: string | null): Promise<string> {
  return db.tx(async (tx) => {
    await checkRefs(tx, null, i);
    const recurrence = i.recurrence ? parseRecurrence(i.recurrence) : null;
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into tasks (title, description, assignee_id, priority, start_date, deadline, status, progress, parent_id, content_id,
                          campaign_id, approver_id, file_ref, notes, estimated_hours, recurrence, created_by, completed_at)
       values ($1, $2, $3, $4, $5::date, $6::timestamptz, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17,
               case when $7 = 'completed' then now() end)
       returning id`,
      [i.title, i.description, i.assigneeId, i.priority, i.startDate, recurrence ? null : i.deadline, i.status, i.progress, i.parentId,
        i.contentId, i.campaignId, i.approverId, i.fileRef, i.notes, i.estimatedHours, recurrence ? JSON.stringify(recurrence) : null, actorId],
    );
    await saveRelations(tx, id, i);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "task.create", entityType: "task", entityId: id, next: snap(i) });
    if (i.assigneeId && !recurrence) await notifyAssigned(tx, id, i.assigneeId, i.title, i.deadline);
    return id;
  });
}

export async function updateTask(db: Db, id: string, i: TaskInput, actorId: string | null, reason?: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const before = await getTask(tx, id);
    if (!before) throw new DomainError("وظیفه پیدا نشد.");
    await checkRefs(tx, id, i);
    const recurrence = i.recurrence ? parseRecurrence(i.recurrence) : null;
    await tx.query(
      `update tasks set title = $2, description = $3, assignee_id = $4, priority = $5, start_date = $6::date, deadline = $7::timestamptz,
              status = $8, progress = $9, parent_id = $10, content_id = $11, campaign_id = $12, approver_id = $13, file_ref = $14,
              notes = $15, estimated_hours = $16, recurrence = $17::jsonb,
              completed_at = case when $8 = 'completed' then coalesce(completed_at, now()) else null end
        where id = $1`,
      [id, i.title, i.description, i.assigneeId, i.priority, i.startDate, recurrence ? null : i.deadline, i.status, i.progress, i.parentId,
        i.contentId, i.campaignId, i.approverId, i.fileRef, i.notes, i.estimatedHours, recurrence ? JSON.stringify(recurrence) : null],
    );
    await saveRelations(tx, id, i);
    const changes = diff(rowSnap(before), snap(i));
    if (changes) {
      await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "task.update", entityType: "task", entityId: id, previous: changes.previous, next: changes.next, reason });
    }
    if (i.assigneeId && i.assigneeId !== before.assignee_id && !recurrence) await notifyAssigned(tx, id, i.assigneeId, i.title, i.deadline);
  });
}

export const MEMBER_STATUSES: TaskStatus[] = ["todo", "in_progress", "blocked", "under_review", "completed"];

/** Status change from the bot (members: own tasks only) or the panel. */
export async function setTaskStatus(
  db: Db, id: string, status: TaskStatus, actor: { userId: string; isAdmin: boolean },
  extra: { progress?: number; delayReason?: string | null } = {},
): Promise<TaskRow> {
  return db.tx(async (tx) => {
    const before = await getTask(tx, id);
    if (!before) throw new DomainError("وظیفه پیدا نشد.");
    const involved = before.assignee_id === actor.userId || before.collaborator_ids.includes(actor.userId);
    if (!actor.isAdmin) {
      if (!involved) throw new DomainError("این وظیفه به شما اختصاص ندارد.");
      if (!MEMBER_STATUSES.includes(status)) throw new DomainError("این وضعیت فقط توسط ادمین قابل ثبت است.");
      if (before.status === "cancelled") throw new DomainError("این وظیفه لغو شده است.");
    }
    if (status === "completed") {
      const open = before.depends_on.filter((d) => d.status !== "completed" && d.status !== "cancelled");
      if (open.length && !actor.isAdmin) throw new DomainError(`ابتدا وابستگی‌ها باید تکمیل شوند: ${open.map((d) => d.title).join("، ")}`);
    }
    const progress = status === "completed" ? 100 : extra.progress ?? before.progress;
    await tx.query(
      `update tasks set status = $2, progress = $3, delay_reason = coalesce($4, delay_reason),
              completed_at = case when $2 = 'completed' then coalesce(completed_at, now()) else null end
        where id = $1`, [id, status, progress, extra.delayReason ?? null]);
    if (before.status !== status || before.progress !== progress) {
      await writeAudit(tx, {
        actorUserId: actor.userId, actorType: actor.isAdmin ? "admin" : "member", action: "task.status", entityType: "task", entityId: id,
        previous: { status: before.status, progress: before.progress }, next: { status, progress }, reason: extra.delayReason ?? null,
      });
    }
    return (await getTask(tx, id))!;
  });
}

export async function deleteTask(db: Db, id: string, actorId: string, reason: string): Promise<void> {
  const rows = await db.query(`update tasks set deleted_at = now() where id = $1 and deleted_at is null returning id`, [id]);
  if (!rows.length) throw new DomainError("وظیفه پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "task.delete", entityType: "task", entityId: id, reason });
}

/** Open tasks of a member, including tasks shared as collaborator. */
export async function openTasksFor(db: Db, userId: string, now = new Date()): Promise<TaskRow[]> {
  return listTasks(db, { assigneeId: userId, status: "open", includeTemplates: false, limit: 50 }, now);
}

export async function taskOptions(db: Db): Promise<{ id: string; title: string }[]> {
  return db.query(`select id, title from tasks where deleted_at is null and recurrence is null and status not in ('completed', 'cancelled') order by created_at desc limit 300`);
}

// ------------------------------------------------------------- blockers
export const BLOCKER_CATEGORIES: { value: string; label: string }[] = [
  { value: "time", label: "کمبود زمان" },
  { value: "dependency", label: "وابستگی به سایر اعضا" },
  { value: "approval", label: "تأیید نشدن توسط مدیر" },
  { value: "technical", label: "مشکل فنی" },
  { value: "priority", label: "تغییر اولویت" },
  { value: "resources", label: "کمبود منابع" },
  { value: "other", label: "سایر" },
];
export const blockerLabel = (v: string) => BLOCKER_CATEGORIES.find((c) => c.value === v)?.label ?? v;

export async function reportBlocker(
  db: Db, b: { userId: string; category: string; description?: string | null; taskId?: string | null; contentId?: string | null; source: string },
): Promise<string> {
  if (!BLOCKER_CATEGORIES.some((c) => c.value === b.category)) throw new DomainError("دسته مانع نامعتبر است.");
  return db.tx(async (tx) => {
    if (b.taskId) {
      const [t] = await tx.query<{ ok: boolean }>(
        `select (assignee_id = $2 or exists (select 1 from task_collaborators c where c.task_id = t.id and c.user_id = $2)) as ok
           from tasks t where t.id = $1 and t.deleted_at is null`, [b.taskId, b.userId]);
      if (!t?.ok) throw new DomainError("این وظیفه به شما اختصاص ندارد.");
    }
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into blockers (user_id, task_id, content_id, category, description, source) values ($1, $2, $3, $4, $5, $6) returning id`,
      [b.userId, b.taskId ?? null, b.contentId ?? null, b.category, b.description?.slice(0, 2000) ?? null, b.source]);
    if (b.taskId) await tx.query(`update tasks set status = 'blocked' where id = $1 and status not in ('completed', 'cancelled')`, [b.taskId]);
    await writeAudit(tx, { actorUserId: b.userId, actorType: "member", action: "blocker.report", entityType: "blocker", entityId: id, next: { category: b.category, task_id: b.taskId ?? null } });
    await notifyBlocker(tx, id);
    return id;
  });
}

/** Sends the blocker to the member's manager and/or admins per the alert rule. */
async function notifyBlocker(db: Db, blockerId: string) {
  const [b] = await db.query<{ user_id: string; name: string; manager_id: string | null; category: string; description: string | null; task: string | null; recipients: string[] | null; active: boolean | null }>(
    `select b.user_id, u.full_name as name, u.manager_id, b.category, b.description, t.title as task, r.recipients, r.is_active as active
       from blockers b join users u on u.id = b.user_id left join tasks t on t.id = b.task_id
       left join alert_rules r on r.key = 'blocker_reported'
      where b.id = $1`, [blockerId]);
  if (!b || b.active === false) return;
  const recipients = new Set<string>();
  const rules = b.recipients ?? ["manager", "admins"];
  if (rules.includes("manager") && b.manager_id) recipients.add(b.manager_id);
  if (rules.includes("admins") || (rules.includes("manager") && !b.manager_id)) {
    for (const a of await db.query<{ id: string }>(`select id from users where role = 'ADMIN' and status = 'active' and deleted_at is null`)) recipients.add(a.id);
  }
  recipients.delete(b.user_id);
  const detail = [b.task ? `وظیفه: ${b.task}` : null, b.description].filter(Boolean).join("\n");
  const text = await renderTemplate(db, "alert.blocker_reported", { name: b.name, category: blockerLabel(b.category), detail });
  for (const r of recipients) {
    await enqueueText(db, r, text, `blocker:${blockerId}:${r}`, { kind: "alert.blocker_reported", featureKey: "task_management" });
  }
}

export interface BlockerRow {
  id: string; user_id: string; user_name: string; task_id: string | null; task: string | null; content_id: string | null; content: string | null;
  category: string; description: string | null; source: string; status: "open" | "resolved"; resolution: string | null;
  resolved_by_name: string | null; created_at: string | Date; resolved_at: string | Date | null;
}

export async function listBlockers(db: Db, f: { status?: "open" | "resolved"; userId?: string; from?: string; to?: string } = {}): Promise<BlockerRow[]> {
  return db.query<BlockerRow>(
    `select b.id, b.user_id, u.full_name as user_name, b.task_id, t.title as task, b.content_id, c.title as content, b.category, b.description,
            b.source, b.status, b.resolution, r.full_name as resolved_by_name, b.created_at, b.resolved_at
       from blockers b join users u on u.id = b.user_id left join tasks t on t.id = b.task_id
       left join content_items c on c.id = b.content_id left join users r on r.id = b.resolved_by
      where ($1::text is null or b.status = $1) and ($2::uuid is null or b.user_id = $2)
        and ($3::date is null or (b.created_at at time zone 'Asia/Tehran')::date >= $3::date)
        and ($4::date is null or (b.created_at at time zone 'Asia/Tehran')::date <= $4::date)
      order by b.status, b.created_at desc limit 300`, [f.status ?? null, f.userId ?? null, f.from ?? null, f.to ?? null]);
}

export async function resolveBlocker(db: Db, id: string, actorId: string, resolution: string | null): Promise<void> {
  const rows = await db.query<{ user_id: string }>(
    `update blockers set status = 'resolved', resolution = $3, resolved_by = $2, resolved_at = now() where id = $1 and status = 'open' returning user_id`,
    [id, actorId, resolution]);
  if (!rows.length) throw new DomainError("مانع باز پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "blocker.resolve", entityType: "blocker", entityId: id, reason: resolution });
  const msg = `✅ مانعی که اعلام کرده بودی بررسی و رفع شد.${resolution ? `\n${resolution.replace(/</g, "&lt;")}` : ""}`;
  await enqueueText(db, rows[0].user_id, msg, `blocker_resolved:${id}`, { kind: "blocker.resolved", featureKey: "task_management" });
}

// ------------------------------------------------- time-change requests
export async function requestTimeChange(db: Db, r: { userId: string; taskId: string | null; requestedDeadline: string | null; reason: string | null }): Promise<string> {
  return db.tx(async (tx) => {
    if (r.taskId) {
      const [t] = await tx.query<{ ok: boolean }>(`select (assignee_id = $2) as ok from tasks where id = $1 and deleted_at is null`, [r.taskId, r.userId]);
      if (!t?.ok) throw new DomainError("این وظیفه به شما اختصاص ندارد.");
      const [dup] = await tx.query(`select 1 from time_change_requests where task_id = $1 and user_id = $2 and status = 'pending'`, [r.taskId, r.userId]);
      if (dup) throw new DomainError("برای این وظیفه درخواست در حال بررسی دارید.");
    }
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into time_change_requests (user_id, task_id, requested_deadline, reason) values ($1, $2, $3::timestamptz, $4) returning id`,
      [r.userId, r.taskId, r.requestedDeadline, r.reason?.slice(0, 1000) ?? null]);
    await writeAudit(tx, { actorUserId: r.userId, actorType: "member", action: "time_request.create", entityType: "time_request", entityId: id, next: { task_id: r.taskId, requested_deadline: r.requestedDeadline } });
    const [u] = await tx.query<{ full_name: string; manager_id: string | null; task: string | null }>(
      `select u.full_name, u.manager_id, t.title as task from users u left join tasks t on t.id = $2 where u.id = $1`, [r.userId, r.taskId]);
    const targets = u.manager_id ? [{ id: u.manager_id }] : await tx.query<{ id: string }>(`select id from users where role = 'ADMIN' and status = 'active' and deleted_at is null`);
    const text = `🕒 <b>درخواست تغییر زمان</b>\n${u.full_name.replace(/</g, "&lt;")}${u.task ? `\nوظیفه: ${u.task.replace(/</g, "&lt;")}` : ""}${r.reason ? `\nدلیل: ${r.reason.replace(/</g, "&lt;")}` : ""}\nبرای بررسی به پنل مدیریت ← وظایف مراجعه کنید.`;
    for (const t of targets) if (t.id !== r.userId) await enqueueText(tx, t.id, text, `time_request:${id}:${t.id}`, { kind: "time_request", featureKey: "task_management" });
    return id;
  });
}

export interface TimeRequestRow {
  id: string; user_name: string; user_id: string; task_id: string | null; task: string | null; current_deadline: string | Date | null;
  requested_deadline: string | Date | null; reason: string | null; status: string; created_at: string | Date;
}

export async function listTimeRequests(db: Db, status: "pending" | "all" = "pending"): Promise<TimeRequestRow[]> {
  return db.query<TimeRequestRow>(
    `select r.id, u.full_name as user_name, r.user_id, r.task_id, t.title as task, t.deadline as current_deadline, r.requested_deadline,
            r.reason, r.status, r.created_at
       from time_change_requests r join users u on u.id = r.user_id left join tasks t on t.id = r.task_id
      where ($1 = 'all' or r.status = 'pending') order by r.created_at desc limit 200`, [status]);
}

export async function decideTimeRequest(db: Db, id: string, approve: boolean, actorId: string, note: string | null, newDeadline: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [r] = await tx.query<{ user_id: string; task_id: string | null; requested_deadline: string | null; status: string }>(
      `select user_id, task_id, requested_deadline, status from time_change_requests where id = $1 for update`, [id]);
    if (!r || r.status !== "pending") throw new DomainError("درخواست در انتظار پیدا نشد.");
    await tx.query(`update time_change_requests set status = $2, decided_by = $3, decided_at = now(), decision_note = $4 where id = $1`,
      [id, approve ? "approved" : "rejected", actorId, note]);
    const deadline = newDeadline ?? r.requested_deadline;
    if (approve && r.task_id && deadline) {
      const [prev] = await tx.query<{ deadline: string | null }>(`select deadline from tasks where id = $1`, [r.task_id]);
      await tx.query(`update tasks set deadline = $2::timestamptz where id = $1`, [r.task_id, deadline]);
      await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "task.update", entityType: "task", entityId: r.task_id, previous: { deadline: prev?.deadline ?? null }, next: { deadline }, reason: `درخواست تغییر زمان${note ? `: ${note}` : ""}` });
    }
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: approve ? "time_request.approve" : "time_request.reject", entityType: "time_request", entityId: id, reason: note });
    await enqueueText(tx, r.user_id, approve ? "✅ درخواست تغییر زمان شما تأیید شد." : `❌ درخواست تغییر زمان شما تأیید نشد.${note ? `\n${note.replace(/</g, "&lt;")}` : ""}`,
      `time_request_decision:${id}`, { kind: "time_request.decision", featureKey: "task_management" });
  });
}
