import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";
import { operationalStages } from "./content";
import { enqueue, enqueueText } from "./notifications";

export type Decision = "approved" | "changes_requested" | "rejected";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Approvers of a content item: configured approval admins, else its approver, else all admins. */
export async function approversFor(db: Db, contentId: string, excludeUserId?: string): Promise<string[]> {
  const [cfg] = await db.query<{ value: unknown }>(`select value from system_settings where key = 'approval_admin_ids'`);
  const configured = Array.isArray(cfg?.value) ? (cfg!.value as string[]) : [];
  let ids: string[] = [];
  if (configured.length) {
    ids = (await db.query<{ id: string }>(`select id from users where id = any($1::uuid[]) and role = 'ADMIN' and status = 'active' and deleted_at is null`, [`{${configured.join(",")}}`])).map((r) => r.id);
  }
  if (!ids.length) {
    const [c] = await db.query<{ approver_id: string | null }>(
      `select c.approver_id from content_items c join users u on u.id = c.approver_id and u.status = 'active' and u.deleted_at is null where c.id = $1`, [contentId]);
    if (c?.approver_id) ids = [c.approver_id];
  }
  if (!ids.length) ids = (await db.query<{ id: string }>(`select id from users where role = 'ADMIN' and status = 'active' and deleted_at is null`)).map((r) => r.id);
  const filtered = ids.filter((i) => i !== excludeUserId);
  return filtered.length ? filtered : ids;
}

/** Can this user decide on approvals for this content? */
export async function canApprove(db: Db, userId: string, contentId: string): Promise<boolean> {
  const [u] = await db.query<{ role: string }>(`select role from users where id = $1 and status = 'active' and deleted_at is null`, [userId]);
  if (!u) return false;
  if (u.role === "ADMIN") return true;
  return (await approversFor(db, contentId)).includes(userId);
}

/**
 * A producer submits a new version. Earlier open versions are superseded:
 * approving an old version never approves a new one.
 */
export async function submitVersion(db: Db, contentId: string, userId: string, mediaIds: string[], note: string | null, now = new Date()): Promise<{ versionId: string; versionNo: number; approvers: string[] }> {
  const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for('content_approval', $1) as on`, [userId]);
  if (!on) throw new DomainError("ماژول تأیید محتوا فعال نیست.");
  return db.tx(async (tx) => {
    const [c] = await tx.query<{ status: string; title: string; involved: boolean; stage: string }>(
      `select c.status, c.title, c.stage,
              ($2 in (c.producer_id, c.designer_id, c.editor_id) or exists (select 1 from users u where u.id = $2 and u.role = 'ADMIN')) as involved
         from content_items c where c.id = $1 and c.deleted_at is null for update`, [contentId, userId]);
    if (!c) throw new DomainError("محتوا پیدا نشد.");
    if (c.status !== "active") throw new DomainError("این محتوا فعال نیست.");
    if (!c.involved) throw new DomainError("فقط تولیدکنندگان این محتوا یا ادمین می‌توانند نسخه ارسال کنند.");
    if (mediaIds.length) {
      const own = await tx.query(`select 1 from media_references where id = any($1::uuid[]) and sender_id = $2`, [`{${mediaIds.join(",")}}`, userId]);
      if (own.length !== mediaIds.length) throw new DomainError("فایل‌ها متعلق به شما نیستند.");
    }
    await tx.query(`update approval_requests set status = 'cancelled' where content_id = $1 and status = 'open'`, [contentId]);
    await tx.query(`update content_versions set status = 'superseded' where content_id = $1 and status = 'submitted'`, [contentId]);
    const [{ id, version_no }] = await tx.query<{ id: string; version_no: number }>(
      `insert into content_versions (content_id, version_no, submitted_by, note, created_at)
       values ($1, coalesce((select max(version_no) from content_versions where content_id = $1), 0) + 1, $2, $3, $4::timestamptz)
       returning id, version_no`, [contentId, userId, note, now.toISOString()]);
    for (const [i, m] of mediaIds.entries()) {
      await tx.query(`insert into content_version_media (version_id, media_id, sort_order) values ($1, $2, $3)`, [id, m, i]);
      await tx.query(`update media_references set content_id = $2 where id = $1`, [m, contentId]);
    }
    await tx.query(`insert into approval_requests (content_id, version_id, requested_by, requested_at) values ($1, $2, $3, $4::timestamptz)`, [contentId, id, userId, now.toISOString()]);
    // Move to the approval stage if the content has not reached it yet.
    const stages = await operationalStages(tx);
    const approval = stages.find((s) => s.is_approval);
    const curIdx = stages.findIndex((s) => s.key === c.stage);
    const apIdx = stages.findIndex((s) => s.is_approval);
    await tx.query(`update content_items set approval_status = 'pending'${approval && curIdx < apIdx ? ", stage = $2" : ""} where id = $1`,
      approval && curIdx < apIdx ? [contentId, approval.key] : [contentId]);
    await writeAudit(tx, { actorUserId: userId, actorType: "member", action: "content.version_submit", entityType: "content", entityId: contentId, next: { version_no, media: mediaIds.length, note } });
    const approvers = await approversFor(tx, contentId, userId);
    for (const a of approvers) {
      await enqueue(tx, { kind: "approval.request", userId: a, featureKey: "content_approval", dedupeKey: `approval_request:${id}:${a}`, payload: { version_id: id }, runAt: now });
    }
    return { versionId: id, versionNo: version_no, approvers };
  });
}

export interface VersionInfo {
  id: string; content_id: string; version_no: number; status: string; note: string | null; submitted_by: string; submitter: string;
  created_at: string | Date; title: string; publish_date: string; publish_time: string | null; platforms: string[];
  latest: boolean; request_id: string | null; request_status: string | null; requested_at: string | Date | null;
  media: { id: string; media_type: string; chat_id: number; message_id: number; file_name: string | null; caption: string | null }[];
}

export async function getVersion(db: Db, versionId: string): Promise<VersionInfo | null> {
  const [v] = await db.query<VersionInfo>(
    `select v.id, v.content_id, v.version_no, v.status, v.note, v.submitted_by, u.full_name as submitter, v.created_at,
            c.title, c.publish_date::text as publish_date, to_char(c.publish_time, 'HH24:MI') as publish_time,
            coalesce((select array_agg(p.name order by p.sort_order) from content_platforms x join platforms p on p.id = x.platform_id where x.content_id = c.id), '{}') as platforms,
            (v.version_no = (select max(version_no) from content_versions where content_id = v.content_id)) as latest,
            r.id as request_id, r.status as request_status, r.requested_at,
            coalesce((select json_agg(json_build_object('id', m.id, 'media_type', m.media_type, 'chat_id', m.chat_id, 'message_id', m.message_id,
                       'file_name', m.file_name, 'caption', m.caption) order by vm.sort_order)
                       from content_version_media vm join media_references m on m.id = vm.media_id where vm.version_id = v.id), '[]'::json) as media
       from content_versions v join users u on u.id = v.submitted_by join content_items c on c.id = v.content_id
       left join approval_requests r on r.version_id = v.id
      where v.id = $1`, [versionId]);
  return v ?? null;
}

export async function versionsOf(db: Db, contentId: string) {
  return db.query<{ id: string; version_no: number; status: string; submitter: string; note: string | null; created_at: string | Date;
    decisions: { decision: string; comment: string | null; by: string; at: string }[]; media_count: number; requested_at: string | Date | null; decided_at: string | Date | null }>(
    `select v.id, v.version_no, v.status, u.full_name as submitter, v.note, v.created_at, r.requested_at, r.decided_at,
            (select count(*)::int from content_version_media vm where vm.version_id = v.id) as media_count,
            coalesce((select json_agg(json_build_object('decision', a.decision, 'comment', a.comment, 'by', du.full_name, 'at', a.created_at) order by a.created_at)
                       from approvals a join users du on du.id = a.decided_by where a.version_id = v.id), '[]'::json) as decisions
       from content_versions v join users u on u.id = v.submitted_by left join approval_requests r on r.version_id = v.id
      where v.content_id = $1 order by v.version_no desc`, [contentId]);
}

/** One valid decision per version; only the latest version can be decided. */
export async function decide(db: Db, versionId: string, actorId: string, decision: Decision, comment: string | null, now = new Date()): Promise<void> {
  await db.tx(async (tx) => {
    const v = await getVersion(tx, versionId);
    if (!v) throw new DomainError("نسخه پیدا نشد.");
    if (!(await canApprove(tx, actorId, v.content_id))) throw new DomainError("شما مجوز تأیید این محتوا را ندارید.");
    if (!v.latest) throw new DomainError("نسخه جدیدتری از این محتوا ارسال شده است؛ نسخه جدید را بررسی کنید.");
    if (decision !== "approved" && !comment?.trim() && decision === "changes_requested") throw new DomainError("توضیح اصلاحات را بنویسید.");
    const closed = await tx.query<{ id: string }>(
      `update approval_requests set status = 'closed', decided_at = $3::timestamptz, decided_by = $2 where version_id = $1 and status = 'open' returning id`,
      [versionId, actorId, now.toISOString()]);
    if (!closed.length) throw new DomainError("برای این نسخه قبلاً تصمیم ثبت شده است.");
    await tx.query(`update content_versions set status = $2 where id = $1`, [versionId, decision]);
    await tx.query(`insert into approvals (request_id, version_id, decided_by, decision, comment, created_at) values ($1, $2, $3, $4, $5, $6::timestamptz)`,
      [closed[0].id, versionId, actorId, decision, comment?.slice(0, 2000) ?? null, now.toISOString()]);
    await tx.query(`update content_items set approval_status = $2 where id = $1`, [v.content_id, decision]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: `content.${decision === "approved" ? "approve" : decision === "rejected" ? "reject" : "changes_request"}`, entityType: "content", entityId: v.content_id, next: { version_no: v.version_no, comment }, reason: comment });

    const tag = `${esc(v.title)} (نسخه ${v.version_no})`;
    if (decision === "approved") {
      // Approval is permission to publish, not a publication record.
      const stages = await operationalStages(tx);
      const [c] = await tx.query<{ stage: string; publisher_id: string | null }>(`select stage, publisher_id from content_items where id = $1`, [v.content_id]);
      const cur = stages.findIndex((s) => s.key === c.stage);
      if (stages[cur]?.is_approval && stages[cur + 1]) {
        await tx.query(`update content_items set stage = $2 where id = $1`, [v.content_id, stages[cur + 1].key]);
        await tx.query(`insert into content_workflow_steps (content_id, stage_key, status, completed_at, completed_by) values ($1, $2, 'done', now(), $3)
                        on conflict (content_id, stage_key) do update set status = 'done', completed_at = now(), completed_by = excluded.completed_by`, [v.content_id, c.stage, actorId]);
      }
      await enqueueText(tx, v.submitted_by, `✅ <b>${tag}</b> تأیید نهایی شد.${comment ? `\n💬 ${esc(comment)}` : ""}`, `approval_result:${versionId}:${v.submitted_by}`, { kind: "approval.result", featureKey: "content_approval" });
      if (c.publisher_id && c.publisher_id !== v.submitted_by) {
        await enqueueText(tx, c.publisher_id, `📢 <b>${tag}</b> تأیید شد و آماده انتشار است.\nتاریخ: ${v.publish_date}${v.publish_time ? ` ساعت ${v.publish_time}` : ""}\nپلتفرم‌ها: ${esc(v.platforms.join("، "))}`,
          `approval_ready:${versionId}:${c.publisher_id}`, { kind: "approval.ready", featureKey: "content_approval" });
      }
    } else {
      const head = decision === "rejected" ? `❌ <b>${tag}</b> رد شد.` : `✏️ برای <b>${tag}</b> درخواست اصلاح ثبت شد.`;
      await enqueueText(tx, v.submitted_by, `${head}${comment ? `\n💬 ${esc(comment)}` : ""}${decision === "changes_requested" ? "\n\nنسخه اصلاح‌شده را از «📤 ارسال محتوا» بفرستید و به همین محتوا وصل کنید." : ""}`,
        `approval_result:${versionId}:${v.submitted_by}`, { kind: "approval.result", featureKey: "content_approval" });
    }
  });
}

export async function addComment(db: Db, versionId: string, actorId: string, comment: string): Promise<void> {
  const text = comment.trim();
  if (!text) throw new DomainError("متن نظر خالی است.");
  const v = await getVersion(db, versionId);
  if (!v) throw new DomainError("نسخه پیدا نشد.");
  if (!(await canApprove(db, actorId, v.content_id))) throw new DomainError("شما مجوز این کار را ندارید.");
  await db.query(`insert into approvals (request_id, version_id, decided_by, decision, comment) values ($1, $2, $3, 'comment', $4)`, [v.request_id, versionId, actorId, text.slice(0, 2000)]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "content.comment", entityType: "content", entityId: v.content_id, next: { version_no: v.version_no, comment: text } });
  await enqueueText(db, v.submitted_by, `💬 نظر مدیر درباره <b>${esc(v.title)}</b> (نسخه ${v.version_no}):\n${esc(text)}`, `approval_comment:${versionId}:${Date.now()}`, { kind: "approval.comment", featureKey: "content_approval" });
}

export async function snooze(db: Db, versionId: string, actorId: string, minutes: number, now = new Date()): Promise<void> {
  const v = await getVersion(db, versionId);
  if (!v || !(await canApprove(db, actorId, v.content_id))) throw new DomainError("شما مجوز این کار را ندارید.");
  await db.query(`update approval_requests set snoozed_until = $2::timestamptz where version_id = $1 and status = 'open'`, [versionId, new Date(now.getTime() + minutes * 60_000).toISOString()]);
}

export interface PendingApproval {
  version_id: string; content_id: string; title: string; version_no: number; submitter: string; requested_at: string | Date;
  publish_date: string; publish_time: string | null; media_count: number; urgent: boolean; platforms: string[];
}

/** Open requests the user may decide on (all for admins). */
export async function pendingApprovals(db: Db, userId: string | null, today?: string): Promise<PendingApproval[]> {
  const rows = await db.query<PendingApproval & { approver_id: string | null }>(
    `select r.version_id, r.content_id, c.title, v.version_no, u.full_name as submitter, r.requested_at, c.publish_date::text as publish_date,
            to_char(c.publish_time, 'HH24:MI') as publish_time, c.approver_id,
            (select count(*)::int from content_version_media vm where vm.version_id = v.id) as media_count,
            ($2::date is not null and c.publish_date <= $2::date + 1) as urgent,
            coalesce((select array_agg(p.name order by p.sort_order) from content_platforms x join platforms p on p.id = x.platform_id where x.content_id = c.id), '{}') as platforms
       from approval_requests r join content_versions v on v.id = r.version_id join content_items c on c.id = r.content_id join users u on u.id = v.submitted_by
      where r.status = 'open' and c.deleted_at is null and c.status = 'active'
      order by c.publish_date, r.requested_at`, [userId, today ?? null]);
  if (!userId) return rows;
  const [u] = await db.query<{ role: string }>(`select role from users where id = $1`, [userId]);
  if (u?.role === "ADMIN") return rows;
  const out: PendingApproval[] = [];
  for (const r of rows) if ((await approversFor(db, r.content_id)).includes(userId)) out.push(r);
  return out;
}

export interface ReminderSettings {
  first_after_minutes: number; interval_minutes: number; max_count: number; window_start: string; window_end: string;
  escalate_after_minutes: number; stop_after_hours: number;
}

export async function reminderSettings(db: Db): Promise<ReminderSettings> {
  const [r] = await db.query<{ value: Partial<ReminderSettings> }>(`select value from system_settings where key = 'approval_reminders'`);
  return { first_after_minutes: 60, interval_minutes: 120, max_count: 3, window_start: "09:00", window_end: "18:00", escalate_after_minutes: 480, stop_after_hours: 72, ...(r?.value ?? {}) };
}

export async function saveReminderSettings(db: Db, s: ReminderSettings, approvalAdminIds: string[], actorId: string): Promise<void> {
  if (s.max_count < 0 || s.max_count > 10 || s.interval_minutes < 15 || s.first_after_minutes < 0) throw new DomainError("مقادیر یادآوری نامعتبر است.");
  await db.query(`insert into system_settings (key, value, updated_by) values ('approval_reminders', $1::jsonb, $2) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by`, [JSON.stringify(s), actorId]);
  await db.query(`insert into system_settings (key, value, updated_by) values ('approval_admin_ids', $1::jsonb, $2) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by`, [JSON.stringify(approvalAdminIds), actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "settings.update", entityType: "setting", entityId: "approval_reminders", next: { ...s, approval_admin_ids: approvalAdminIds } });
}

/** Approval delay KPIs: decision time and waiting items, for a date range (Tehran dates). */
export async function approvalStats(db: Db, from: string, to: string): Promise<{ decided: number; approved: number; changes: number; rejected: number; open: number; avg_minutes: number | null; delayed_publications: number }> {
  const [r] = await db.query<{ decided: number; approved: number; changes: number; rejected: number; open: number; avg_minutes: number | null; delayed_publications: number }>(
    `select
       count(*) filter (where r.status = 'closed')::int as decided,
       count(*) filter (where v.status = 'approved')::int as approved,
       count(*) filter (where v.status = 'changes_requested')::int as changes,
       count(*) filter (where v.status = 'rejected')::int as rejected,
       count(*) filter (where r.status = 'open')::int as open,
       (avg(extract(epoch from (r.decided_at - r.requested_at)) / 60) filter (where r.status = 'closed'))::float8 as avg_minutes,
       (select count(*)::int from publication_records p where p.reason = 'no_approval' and p.planned_date between $1::date and $2::date) as delayed_publications
       from approval_requests r join content_versions v on v.id = r.version_id
      where (r.requested_at at time zone 'Asia/Tehran')::date between $1::date and $2::date`, [from, to]);
  return r;
}
