import type { ContentInput } from "../calendar/validation";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { diff, writeAudit } from "./audit";
import { enqueueText, renderTemplate } from "./notifications";
import { uuidArray } from "./sql-values";

export interface ContentRow {
  id: string;
  title: string;
  topic: string | null;
  content_type_id: string | null;
  content_type: string | null;
  campaign_id: string | null;
  campaign: string | null;
  audience: string | null;
  publish_date: string;
  publish_time: string | null;
  scenario: string | null;
  caption: string | null;
  cta: string | null;
  producer_id: string | null; producer: string | null;
  designer_id: string | null; designer: string | null;
  editor_id: string | null; editor: string | null;
  publisher_id: string | null; publisher: string | null;
  approver_id: string | null; approver: string | null;
  deadline: string | Date | null;
  priority: "low" | "normal" | "high" | "urgent";
  stage: string;
  stage_name: string;
  status: "active" | "done" | "cancelled";
  approval_status: string;
  telegram_file_id: string | null;
  notes: string | null;
  platforms: { id: string; name: string; status: string | null; post_url: string | null }[];
  updated_at: string | Date;
}

const SELECT = `
  select c.id, c.title, c.topic, c.content_type_id, ct.name as content_type, c.campaign_id, cp.name as campaign,
         c.audience, c.publish_date::text as publish_date, to_char(c.publish_time, 'HH24:MI') as publish_time,
         c.scenario, c.caption, c.cta,
         c.producer_id, pu.full_name as producer, c.designer_id, du.full_name as designer,
         c.editor_id, eu.full_name as editor, c.publisher_id, bu.full_name as publisher,
         c.approver_id, au.full_name as approver,
         c.deadline, c.priority, c.stage, ws.name as stage_name, c.status, c.approval_status,
         c.telegram_file_id, c.notes, c.updated_at,
         coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'status', pr.status, 'post_url', pr.post_url) order by p.sort_order)
                     from content_platforms x join platforms p on p.id = x.platform_id
                     left join publication_records pr on pr.content_id = c.id and pr.platform_id = p.id
                    where x.content_id = c.id), '[]'::json) as platforms
    from content_items c
    left join content_types ct on ct.id = c.content_type_id
    left join campaigns cp on cp.id = c.campaign_id
    left join users pu on pu.id = c.producer_id
    left join users du on du.id = c.designer_id
    left join users eu on eu.id = c.editor_id
    left join users bu on bu.id = c.publisher_id
    left join users au on au.id = c.approver_id
    left join workflow_stages ws on ws.key = c.stage`;

export interface ContentFilters {
  from: string;
  to: string;
  platformId?: string;
  campaignId?: string;
  typeId?: string;
  userId?: string;
  stage?: string;
  includeCancelled?: boolean;
}

export async function listContent(db: Db, f: ContentFilters): Promise<ContentRow[]> {
  return db.query<ContentRow>(
    `${SELECT}
      where c.deleted_at is null and c.publish_date between $1::date and $2::date
        and ($3::uuid is null or exists (select 1 from content_platforms x where x.content_id = c.id and x.platform_id = $3))
        and ($4::uuid is null or c.campaign_id = $4)
        and ($5::uuid is null or c.content_type_id = $5)
        and ($6::uuid is null or $6 in (c.producer_id, c.designer_id, c.editor_id, c.publisher_id, c.approver_id))
        and ($7::text is null or c.stage = $7)
        and ($8 or c.status <> 'cancelled')
      order by c.publish_date, c.publish_time nulls last, c.title
      limit 1000`,
    [f.from, f.to, f.platformId ?? null, f.campaignId ?? null, f.typeId ?? null, f.userId ?? null, f.stage ?? null, !!f.includeCancelled],
  );
}

export async function getContent(db: Db, id: string): Promise<ContentRow | null> {
  const [row] = await db.query<ContentRow>(`${SELECT} where c.id = $1 and c.deleted_at is null`, [id]);
  return row ?? null;
}

function snapshot(i: ContentInput): Record<string, unknown> {
  return {
    title: i.title, topic: i.topic, content_type_id: i.contentTypeId, campaign_id: i.campaignId, audience: i.audience,
    publish_date: i.publishDate, publish_time: i.publishTime, scenario: i.scenario, caption: i.caption, cta: i.cta,
    producer_id: i.producerId, designer_id: i.designerId, editor_id: i.editorId, publisher_id: i.publisherId,
    approver_id: i.approverId, deadline: i.deadline ? new Date(i.deadline).toISOString() : null, priority: i.priority,
    platform_ids: [...i.platformIds].sort(), notes: i.notes,
  };
}

function rowSnapshot(r: ContentRow): Record<string, unknown> {
  return {
    title: r.title, topic: r.topic, content_type_id: r.content_type_id, campaign_id: r.campaign_id, audience: r.audience,
    publish_date: r.publish_date, publish_time: r.publish_time, scenario: r.scenario, caption: r.caption, cta: r.cta,
    producer_id: r.producer_id, designer_id: r.designer_id, editor_id: r.editor_id, publisher_id: r.publisher_id,
    approver_id: r.approver_id, deadline: r.deadline ? new Date(r.deadline).toISOString() : null, priority: r.priority,
    platform_ids: r.platforms.map((p) => p.id).sort(), notes: r.notes,
  };
}

async function checkRefs(db: Db, i: ContentInput) {
  const people = [i.producerId, i.designerId, i.editorId, i.publisherId, i.approverId].filter(Boolean) as string[];
  if (people.length) {
    const [{ n }] = await db.query<{ n: number }>(`select count(distinct id)::int as n from users where id = any($1::uuid[]) and deleted_at is null`, [uuidArray([...new Set(people)])]);
    if (n !== new Set(people).size) throw new DomainError("یکی از افراد انتخاب‌شده وجود ندارد.");
  }
  if (i.platformIds.length) {
    const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from platforms where id = any($1::uuid[]) and deleted_at is null`, [uuidArray(i.platformIds)]);
    if (n !== i.platformIds.length) throw new DomainError("یکی از پلتفرم‌ها وجود ندارد.");
  }
}

const COLUMNS = `title, topic, content_type_id, campaign_id, audience, publish_date, publish_time, scenario, caption, cta,
  producer_id, designer_id, editor_id, publisher_id, approver_id, deadline, priority, notes`;

function params(i: ContentInput): unknown[] {
  return [i.title, i.topic, i.contentTypeId, i.campaignId, i.audience, i.publishDate, i.publishTime, i.scenario, i.caption, i.cta,
    i.producerId, i.designerId, i.editorId, i.publisherId, i.approverId, i.deadline, i.priority, i.notes];
}

export async function createContent(db: Db, i: ContentInput, actorId: string | null, importKey?: string, actorType: "admin" | "member" = "admin"): Promise<string> {
  return db.tx(async (tx) => {
    await checkRefs(tx, i);
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into content_items (${COLUMNS}, import_key, created_by)
       values ($1, $2, $3, $4, $5, $6::date, $7::time, $8, $9, $10, $11, $12, $13, $14, $15, $16::timestamptz, $17, $18, $19, $20)
       returning id`,
      [...params(i), importKey ?? null, actorId],
    );
    if (i.platformIds.length) {
      await tx.query(`insert into content_platforms (content_id, platform_id) select $1, unnest($2::uuid[])`, [id, uuidArray(i.platformIds)]);
    }
    await writeAudit(tx, { actorUserId: actorId, actorType, action: "content.create", entityType: "content", entityId: id, next: snapshot(i) });
    return id;
  });
}

export async function updateContent(db: Db, id: string, i: ContentInput, actorId: string | null, reason?: string | null, actorType: "admin" | "member" = "admin"): Promise<void> {
  await db.tx(async (tx) => {
    const before = await getContent(tx, id);
    if (!before) throw new DomainError("محتوا پیدا نشد.");
    await checkRefs(tx, i);
    await tx.query(
      `update content_items set (${COLUMNS}) =
         ($2, $3, $4, $5, $6, $7::date, $8::time, $9, $10, $11, $12, $13, $14, $15, $16, $17::timestamptz, $18, $19)
       where id = $1`,
      [id, ...params(i)],
    );
    await tx.query(`delete from content_platforms where content_id = $1 and not (platform_id = any($2::uuid[]))`, [id, uuidArray(i.platformIds)]);
    if (i.platformIds.length) {
      await tx.query(`insert into content_platforms (content_id, platform_id) select $1, unnest($2::uuid[]) on conflict do nothing`, [id, uuidArray(i.platformIds)]);
    }
    const changes = diff(rowSnapshot(before), snapshot(i));
    if (changes) {
      await writeAudit(tx, { actorUserId: actorId, actorType, action: "content.update", entityType: "content", entityId: id, previous: changes.previous, next: changes.next, reason });
      if ("publish_date" in changes.next || "publish_time" in changes.next) {
        await notifyScheduleChange(tx, id, i.title, `${before.publish_date} ${before.publish_time ?? ""} ← ${i.publishDate} ${i.publishTime ?? ""}`.trim());
      }
    }
  });
}

/** Drag & drop on the calendar. */
export async function moveContent(db: Db, id: string, date: string, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [row] = await tx.query<{ title: string; publish_date: string }>(
      `select title, publish_date::text as publish_date from content_items where id = $1 and deleted_at is null`, [id]);
    if (!row) throw new DomainError("محتوا پیدا نشد.");
    if (row.publish_date === date) return;
    await tx.query(`update content_items set publish_date = $2::date where id = $1`, [id, date]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "content.move", entityType: "content", entityId: id, previous: { publish_date: row.publish_date }, next: { publish_date: date } });
    await notifyScheduleChange(tx, id, row.title, `${row.publish_date} ← ${date}`);
  });
}

async function notifyScheduleChange(db: Db, id: string, title: string, change: string) {
  const people = await db.query<{ id: string }>(
    `select distinct u.id from content_items c
       join users u on u.id in (c.producer_id, c.designer_id, c.editor_id, c.publisher_id)
      where c.id = $1 and u.status = 'active' and u.deleted_at is null
        and feature_enabled_for('content_calendar', u.id)
        and exists (select 1 from alert_rules r where r.key = 'schedule_changed' and r.is_active)`, [id]);
  if (!people.length) return;
  const text = await renderTemplate(db, "alert.schedule_changed", { content: title, change });
  const stamp = Date.now();
  for (const p of people) await enqueueText(db, p.id, text, `schedule_changed:${id}:${p.id}:${stamp}`, { featureKey: "content_calendar", kind: "alert.schedule_changed" });
}

export async function setContentStatus(db: Db, id: string, status: "active" | "cancelled", actorId: string | null, reason: string | null, actorType: "admin" | "member" = "admin"): Promise<void> {
  const rows = await db.query<{ prev: string }>(
    `update content_items c set status = $2 from (select status as prev from content_items where id = $1) p
      where c.id = $1 and c.deleted_at is null returning p.prev`, [id, status]);
  if (!rows.length) throw new DomainError("محتوا پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType, action: status === "cancelled" ? "content.cancel" : "content.restore", entityType: "content", entityId: id, previous: { status: rows[0].prev }, next: { status }, reason });
}

export async function deleteContent(db: Db, id: string, actorId: string | null, reason: string): Promise<void> {
  const rows = await db.query(`update content_items set deleted_at = now() where id = $1 and deleted_at is null returning id`, [id]);
  if (!rows.length) throw new DomainError("محتوا پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "content.delete", entityType: "content", entityId: id, reason });
}

// ---------------------------------------------------------------- workflow
export interface Stage { key: string; name: string; sort_order: number; is_active: boolean; owner_role: string; is_approval: boolean; is_publication: boolean }

export async function listStages(db: Db): Promise<Stage[]> {
  return db.query<Stage>(`select key, name, sort_order, is_active, owner_role, is_approval, is_publication from workflow_stages order by sort_order`);
}

/** Stages that currently apply: active, and approval only when the approval module is on. */
export async function operationalStages(db: Db): Promise<Stage[]> {
  const stages = await listStages(db);
  const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for('content_approval', null) as on`);
  return stages.filter((s) => s.is_active && (!s.is_approval || on));
}

export interface WorkflowStep {
  stage_key: string; stage_name: string; sort_order: number; owner_role: string;
  assignee_id: string | null; assignee: string | null; deadline: string | Date | null; status: string;
  notes: string | null; output_url: string | null; completed_at: string | Date | null; completed_by_name: string | null;
}

export async function workflowSteps(db: Db, contentId: string): Promise<WorkflowStep[]> {
  return db.query<WorkflowStep>(
    `select ws.key as stage_key, ws.name as stage_name, ws.sort_order, ws.owner_role,
            coalesce(s.assignee_id, case ws.owner_role when 'producer' then c.producer_id when 'designer' then coalesce(c.designer_id, c.producer_id)
              when 'editor' then coalesce(c.editor_id, c.producer_id) when 'approver' then c.approver_id when 'publisher' then c.publisher_id end) as assignee_id,
            u.full_name as assignee, s.deadline, coalesce(s.status, 'pending') as status, s.notes, s.output_url, s.completed_at,
            cb.full_name as completed_by_name
       from content_items c cross join workflow_stages ws
       left join content_workflow_steps s on s.content_id = c.id and s.stage_key = ws.key
       left join users u on u.id = coalesce(s.assignee_id, case ws.owner_role when 'producer' then c.producer_id when 'designer' then coalesce(c.designer_id, c.producer_id)
              when 'editor' then coalesce(c.editor_id, c.producer_id) when 'approver' then c.approver_id when 'publisher' then c.publisher_id end)
       left join users cb on cb.id = s.completed_by
      where c.id = $1 and ws.is_active
      order by ws.sort_order`, [contentId]);
}

/**
 * Completes the current stage and moves to the next operational stage,
 * notifying its owner. Approval is skipped when the module is off; when it
 * is on, the approval stage can only be completed by a valid approval
 * (phase 3 sets approval_status = 'approved').
 */
export async function completeStage(db: Db, contentId: string, actor: { userId: string; isAdmin: boolean }, note?: string | null, outputUrl?: string | null): Promise<{ next: string | null }> {
  return db.tx(async (tx) => {
    const [c] = await tx.query<{ stage: string; title: string; status: string; approval_status: string; publish_date: string }>(
      `select stage, title, status, approval_status, publish_date::text as publish_date from content_items where id = $1 and deleted_at is null`, [contentId]);
    if (!c) throw new DomainError("محتوا پیدا نشد.");
    if (c.status !== "active") throw new DomainError("این محتوا فعال نیست.");
    const steps = await workflowSteps(tx, contentId);
    const current = steps.find((s) => s.stage_key === c.stage);
    if (!actor.isAdmin && current?.assignee_id !== actor.userId) throw new DomainError("فقط مسئول این مرحله یا ادمین می‌تواند آن را تکمیل کند.");
    const stages = await operationalStages(tx);
    const cur = stages.find((s) => s.key === c.stage);
    if (cur?.is_approval && c.approval_status !== "approved") throw new DomainError("این مرحله با تأیید نهایی مدیر تکمیل می‌شود.");
    if (cur?.is_publication) throw new DomainError("مرحله انتشار با ثبت وضعیت انتشار در هر پلتفرم تکمیل می‌شود.");

    await tx.query(
      `insert into content_workflow_steps (content_id, stage_key, status, completed_at, completed_by, notes, output_url, assignee_id)
       values ($1, $2, 'done', now(), $3, $4, $5, $6)
       on conflict (content_id, stage_key) do update set status = 'done', completed_at = now(), completed_by = excluded.completed_by,
         notes = coalesce(excluded.notes, content_workflow_steps.notes), output_url = coalesce(excluded.output_url, content_workflow_steps.output_url)`,
      [contentId, c.stage, actor.userId, note ?? null, outputUrl ?? null, current?.assignee_id ?? null]);

    const curIdx = stages.findIndex((s) => s.key === c.stage);
    const next = stages.slice(curIdx + 1)[0] ?? (curIdx === -1 ? stages[0] : null);
    if (!next) return { next: null };
    const approvalStatus = next.is_approval ? "pending" : c.approval_status;
    await tx.query(`update content_items set stage = $2, approval_status = $3 where id = $1`, [contentId, next.key, approvalStatus]);
    await tx.query(
      `insert into content_workflow_steps (content_id, stage_key, status, started_at) values ($1, $2, 'in_progress', now())
       on conflict (content_id, stage_key) do update set status = 'in_progress', started_at = now(), completed_at = null`, [contentId, next.key]);
    await writeAudit(tx, { actorUserId: actor.userId, actorType: actor.isAdmin ? "admin" : "member", action: "content.stage", entityType: "content", entityId: contentId, previous: { stage: c.stage }, next: { stage: next.key }, reason: note ?? null });

    const nextStep = (await workflowSteps(tx, contentId)).find((s) => s.stage_key === next.key);
    if (nextStep?.assignee_id) {
      const text = await renderTemplate(tx, "workflow.next_stage", { content: c.title, stage: next.name, deadline: "" });
      await enqueueText(tx, nextStep.assignee_id, text, `workflow:${contentId}:${next.key}:${Date.now()}`, { featureKey: "content_calendar", kind: "workflow.next_stage" });
    }
    return { next: next.key };
  });
}

export async function setStage(db: Db, contentId: string, stage: string, actorId: string, reason: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [c] = await tx.query<{ stage: string }>(`select stage from content_items where id = $1 and deleted_at is null`, [contentId]);
    if (!c) throw new DomainError("محتوا پیدا نشد.");
    const [s] = await tx.query(`select 1 from workflow_stages where key = $1`, [stage]);
    if (!s) throw new DomainError("مرحله نامعتبر است.");
    await tx.query(`update content_items set stage = $2 where id = $1`, [contentId, stage]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "content.stage", entityType: "content", entityId: contentId, previous: { stage: c.stage }, next: { stage }, reason });
  });
}

export async function updateStage(db: Db, key: string, patch: { name: string; sortOrder: number; isActive: boolean; ownerRole: string }, actorId: string): Promise<void> {
  if (!["producer", "designer", "editor", "approver", "publisher"].includes(patch.ownerRole)) throw new DomainError("مسئول مرحله نامعتبر است.");
  const [before] = await db.query(`select name, sort_order, is_active, owner_role from workflow_stages where key = $1`, [key]);
  if (!before) throw new DomainError("مرحله پیدا نشد.");
  if (key === "publication" && !patch.isActive) throw new DomainError("مرحله انتشار قابل غیرفعال‌سازی نیست.");
  await db.query(`update workflow_stages set name = $2, sort_order = $3, is_active = $4, owner_role = $5 where key = $1`, [key, patch.name, patch.sortOrder, patch.isActive, patch.ownerRole]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "workflow.update", entityType: "workflow_stage", entityId: key, previous: before, next: patch });
}

// ----------------------------------------------------- per-person view
/** Content on a date that involves the member (any role). */
export async function contentForMember(db: Db, userId: string, date: string): Promise<ContentRow[]> {
  return listContent(db, { from: date, to: date, userId });
}

export async function contentTypes(db: Db): Promise<{ id: string; key: string; name: string }[]> {
  return db.query(`select id, key, name from content_types where deleted_at is null and is_active order by sort_order`);
}

export async function campaignOptions(db: Db): Promise<{ id: string; name: string }[]> {
  return db.query(`select id, name from campaigns where deleted_at is null and status not in ('completed', 'cancelled') order by name`);
}
