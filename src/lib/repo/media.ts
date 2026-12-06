import type { Db } from "../db-types";
import { DomainError } from "../errors";
import type { TgMessage } from "../telegram/types";
import { writeAudit } from "./audit";
import { enqueue } from "./notifications";

export type MediaType = "photo" | "video" | "document" | "audio" | "voice" | "animation";

/** Extracts the file reference from a Telegram message. Nothing is downloaded. */
export function mediaOf(msg: TgMessage): { type: MediaType; file_id: string; file_unique_id: string; file_name: string | null; file_size: number | null; mime_type: string | null } | null {
  const pick = (type: MediaType, f: { file_id: string; file_unique_id: string; file_name?: string; file_size?: number; mime_type?: string } | undefined) =>
    f ? { type, file_id: f.file_id, file_unique_id: f.file_unique_id, file_name: f.file_name ?? null, file_size: f.file_size ?? null, mime_type: f.mime_type ?? null } : null;
  return pick("photo", msg.photo?.[msg.photo.length - 1]) ?? pick("video", msg.video) ?? pick("animation", msg.animation)
    ?? pick("voice", msg.voice) ?? pick("audio", msg.audio) ?? pick("document", msg.document);
}

export async function mediaPermissions(db: Db, userId: string): Promise<{ canSend: boolean; canBroadcast: boolean; isAdmin: boolean }> {
  const [u] = await db.query<{ can_send_media: boolean; can_broadcast: boolean; role: string }>(`select can_send_media, can_broadcast, role from users where id = $1`, [userId]);
  const isAdmin = u?.role === "ADMIN";
  return { canSend: isAdmin || !!u?.can_send_media, canBroadcast: isAdmin || !!u?.can_broadcast, isAdmin };
}

/**
 * Stores the file reference and adds it to the sender's open draft.
 * Album items arrive as separate updates; they all join one draft.
 * Returns created = true only for the first item (so the bot prompts once).
 */
export async function addToDraft(db: Db, senderId: string, chatId: number, msg: TgMessage): Promise<{ draftId: string; created: boolean; count: number }> {
  const m = mediaOf(msg);
  if (!m) throw new DomainError("این نوع پیام فایل قابل ارسال ندارد.");
  const [ref] = await db.query<{ id: string }>(
    `insert into media_references (sender_id, file_id, file_unique_id, chat_id, message_id, media_group_id, media_type, file_name, file_size, mime_type, caption)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (chat_id, message_id) do update set file_id = excluded.file_id returning id`,
    [senderId, m.file_id, m.file_unique_id, chatId, msg.message_id, msg.media_group_id ?? null, m.type, m.file_name, m.file_size, m.mime_type, msg.caption?.slice(0, 1000) ?? null]);
  // Drafts older than 30 minutes are abandoned.
  await db.query(`update media_distributions set status = 'cancelled' where sender_id = $1 and status = 'draft' and updated_at < now() - interval '30 minutes'`, [senderId]);
  const inserted = await db.query<{ id: string }>(
    `insert into media_distributions (sender_id) values ($1) on conflict (sender_id) where status = 'draft' do nothing returning id`, [senderId]);
  const [draft] = await db.query<{ id: string }>(`select id from media_distributions where sender_id = $1 and status = 'draft'`, [senderId]);
  await db.query(
    `insert into media_distribution_items (distribution_id, media_id, sort_order)
     values ($1, $2, (select count(*) from media_distribution_items where distribution_id = $1)) on conflict do nothing`, [draft.id, ref.id]);
  await db.query(`update media_distributions set updated_at = now() where id = $1`, [draft.id]);
  const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from media_distribution_items where distribution_id = $1`, [draft.id]);
  return { draftId: draft.id, created: inserted.length > 0, count: n };
}

export interface Draft {
  id: string; sender_id: string; content_id: string | null; content_title: string | null; status: string; purpose: string | null;
  audience: Audience | null; media: { id: string; media_type: string; chat_id: number; message_id: number; file_name: string | null }[];
}

export async function getDraft(db: Db, id: string): Promise<Draft | null> {
  const [d] = await db.query<Draft>(
    `select d.id, d.sender_id, d.content_id, c.title as content_title, d.status, d.purpose, d.audience,
            coalesce((select json_agg(json_build_object('id', m.id, 'media_type', m.media_type, 'chat_id', m.chat_id, 'message_id', m.message_id, 'file_name', m.file_name) order by i.sort_order)
                       from media_distribution_items i join media_references m on m.id = i.media_id where i.distribution_id = d.id), '[]'::json) as media
       from media_distributions d left join content_items c on c.id = d.content_id where d.id = $1`, [id]);
  return d ?? null;
}

export async function ownDraft(db: Db, id: string, userId: string): Promise<Draft> {
  const d = await getDraft(db, id);
  if (!d || d.sender_id !== userId) throw new DomainError("این ارسال متعلق به شما نیست.");
  if (d.status !== "draft") throw new DomainError("این ارسال قبلاً انجام یا لغو شده است.");
  return d;
}

export async function linkDraftContent(db: Db, draftId: string, userId: string, contentId: string | null): Promise<void> {
  await ownDraft(db, draftId, userId);
  if (contentId) {
    const [c] = await db.query(`select 1 from content_items where id = $1 and deleted_at is null and status = 'active'`, [contentId]);
    if (!c) throw new DomainError("محتوا پیدا نشد.");
  }
  await db.query(`update media_distributions set content_id = $2 where id = $1`, [draftId, contentId]);
}

export async function cancelDraft(db: Db, draftId: string, userId: string): Promise<void> {
  await ownDraft(db, draftId, userId);
  await db.query(`update media_distributions set status = 'cancelled' where id = $1`, [draftId]);
}

/** Content a sender may attach files to (involved or admin), soonest first. */
export async function attachableContent(db: Db, userId: string, today: string): Promise<{ id: string; title: string; publish_date: string }[]> {
  return db.query(
    `select c.id, c.title, c.publish_date::text as publish_date from content_items c
      where c.deleted_at is null and c.status = 'active' and c.publish_date >= $2::date - 7
        and ($1 in (c.producer_id, c.designer_id, c.editor_id, c.publisher_id) or exists (select 1 from users u where u.id = $1 and u.role = 'ADMIN'))
      order by c.publish_date limit 10`, [userId, today]);
}

export type Audience =
  | { type: "all" } | { type: "admins" } | { type: "job_title"; id: string } | { type: "users"; ids: string[] }
  | { type: "group"; id: string } | { type: "manager" } | { type: "publisher" };

/** Audiences that reach many people need the bulk-send permission. */
export function needsBroadcast(a: Audience): boolean {
  return a.type === "all" || a.type === "admins" || a.type === "job_title" || a.type === "group" || (a.type === "users" && a.ids.length > 3);
}

export async function resolveMediaAudience(db: Db, senderId: string, a: Audience, contentId: string | null): Promise<{ users: { id: string; full_name: string }[]; groups: { id: string; title: string | null }[] }> {
  const base = `select u.id, u.full_name from users u join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null and not t.is_blocked
                 where u.status = 'active' and u.deleted_at is null and u.id <> $1`;
  switch (a.type) {
    case "all": return { users: await db.query(`${base} order by u.full_name`, [senderId]), groups: [] };
    case "admins": return { users: await db.query(`${base} and u.role = 'ADMIN' order by u.full_name`, [senderId]), groups: [] };
    case "job_title": return { users: await db.query(`${base} and u.job_title_id = $2 order by u.full_name`, [senderId, a.id]), groups: [] };
    case "users": return { users: await db.query(`${base} and u.id = any($2::uuid[]) order by u.full_name`, [senderId, `{${a.ids.join(",")}}`]), groups: [] };
    case "manager": return { users: await db.query(`${base} and u.id = (select manager_id from users where id = $1)`, [senderId]), groups: [] };
    case "publisher":
      if (!contentId) throw new DomainError("برای ارسال به مسئول انتشار، ابتدا فایل را به محتوا وصل کنید.");
      return { users: await db.query(`${base} and u.id = (select publisher_id from content_items where id = $2)`, [senderId, contentId]), groups: [] };
    case "group": return { users: [], groups: await db.query(`select id, title from telegram_groups where id = $1 and is_active`, [a.id]) };
  }
}

/** Confirms a draft: one recipient row and one queued copy job per recipient. */
export async function confirmDistribution(db: Db, draftId: string, senderId: string, a: Audience, now = new Date()): Promise<{ recipients: number }> {
  const d = await ownDraft(db, draftId, senderId);
  const perm = await mediaPermissions(db, senderId);
  if (!perm.canSend) throw new DomainError("مجوز ارسال رسانه برای شما فعال نیست.");
  if (needsBroadcast(a) && !perm.canBroadcast) throw new DomainError("مجوز ارسال گروهی برای شما فعال نیست.");
  if (!d.media.length) throw new DomainError("فایلی برای ارسال وجود ندارد.");
  const { users, groups } = await resolveMediaAudience(db, senderId, a, d.content_id);
  if (!users.length && !groups.length) throw new DomainError("گیرنده فعال و متصل به ربات پیدا نشد.");
  return db.tx(async (tx) => {
    const done = await tx.query(`update media_distributions set status = 'confirmed', purpose = 'distribution', audience = $2::jsonb, confirmed_at = now() where id = $1 and status = 'draft' returning id`, [draftId, JSON.stringify(a)]);
    if (!done.length) throw new DomainError("این ارسال قبلاً انجام شده است.");
    for (const u of users) {
      const [r] = await tx.query<{ id: string }>(`insert into media_recipients (distribution_id, user_id) values ($1, $2) returning id`, [draftId, u.id]);
      await enqueue(tx, { kind: "media.copy", userId: u.id, featureKey: "smart_media_distribution", dedupeKey: `media:${r.id}`, payload: { recipient_id: r.id }, runAt: now, createdBy: senderId });
    }
    for (const g of groups) {
      const [r] = await tx.query<{ id: string }>(`insert into media_recipients (distribution_id, group_id) values ($1, $2) returning id`, [draftId, g.id]);
      const [chat] = await tx.query<{ chat_id: number }>(`select chat_id from telegram_groups where id = $1`, [g.id]);
      await enqueue(tx, { kind: "media.copy", chatId: chat.chat_id, featureKey: "smart_media_distribution", dedupeKey: `media:${r.id}`, payload: { recipient_id: r.id }, runAt: now, createdBy: senderId });
    }
    await writeAudit(tx, { actorUserId: senderId, actorType: perm.isAdmin ? "admin" : "member", action: "media.distribute", entityType: "media_distribution", entityId: draftId, next: { audience: a, recipients: users.length + groups.length, files: d.media.length } });
    return { recipients: users.length + groups.length };
  });
}

/** Marks a draft as used for an approval submission. */
export async function markDraftForApproval(db: Db, draftId: string, versionId: string): Promise<void> {
  await db.query(`update media_distributions set status = 'done', purpose = 'approval', version_id = $2, confirmed_at = now() where id = $1`, [draftId, versionId]);
}

export async function acknowledge(db: Db, recipientId: string, userId: string): Promise<boolean> {
  const rows = await db.query(
    `update media_recipients set status = 'acknowledged', acknowledged_at = coalesce(acknowledged_at, now())
      where id = $1 and user_id = $2 and status in ('sent', 'acknowledged') returning id`, [recipientId, userId]);
  return rows.length > 0;
}

export interface DistributionRow {
  id: string; sender: string; content_title: string | null; created_at: string | Date; confirmed_at: string | Date | null; status: string; purpose: string | null;
  files: number; audience: Audience | null; counts: Record<string, number>;
}

export async function listDistributions(db: Db, limit = 50): Promise<DistributionRow[]> {
  return db.query<DistributionRow>(
    `select d.id, u.full_name as sender, c.title as content_title, d.created_at, d.confirmed_at, d.status, d.purpose, d.audience,
            (select count(*)::int from media_distribution_items i where i.distribution_id = d.id) as files,
            coalesce((select json_object_agg(status, n) from (select status, count(*)::int as n from media_recipients r where r.distribution_id = d.id group by status) s), '{}'::json) as counts
       from media_distributions d join users u on u.id = d.sender_id left join content_items c on c.id = d.content_id
      where d.status <> 'draft' order by d.created_at desc limit $1`, [limit]);
}

export async function distributionRecipients(db: Db, id: string) {
  return db.query<{ id: string; name: string; status: string; error: string | null; sent_at: string | Date | null; acknowledged_at: string | Date | null }>(
    `select r.id, coalesce(u.full_name, g.title, 'گروه') as name, r.status, r.error, r.sent_at, r.acknowledged_at
       from media_recipients r left join users u on u.id = r.user_id left join telegram_groups g on g.id = r.group_id
      where r.distribution_id = $1 order by name`, [id]);
}

export async function retryRecipient(db: Db, recipientId: string, actorId: string): Promise<void> {
  const rows = await db.query(`update media_recipients set status = 'retrying', error = null where id = $1 and status = 'failed' returning id`, [recipientId]);
  if (!rows.length) throw new DomainError("فقط ارسال‌های ناموفق قابل تکرار هستند.");
  await db.query(`update notification_jobs set status = 'pending', run_at = now(), max_attempts = attempts + 1, last_error = null where dedupe_key = $1`, [`media:${recipientId}`]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "media.retry", entityType: "media_recipient", entityId: recipientId });
}

// ----------------------------------------------------------------- groups
export async function recordGroup(db: Db, chatId: number, title: string | null, status: string, addedBy: number | null): Promise<void> {
  await db.query(
    `insert into telegram_groups (chat_id, title, bot_status, added_by_telegram_id) values ($1::bigint, $2, $3, $4::bigint)
     on conflict (chat_id) do update set title = excluded.title, bot_status = excluded.bot_status,
       is_active = case when excluded.bot_status in ('left', 'kicked') then false else telegram_groups.is_active end`,
    [chatId, title, status, addedBy]);
}

export async function listGroups(db: Db) {
  return db.query<{ id: string; chat_id: number; title: string | null; bot_status: string; is_active: boolean }>(`select id, chat_id, title, bot_status, is_active from telegram_groups order by created_at desc`);
}

export async function setGroupActive(db: Db, id: string, active: boolean, actorId: string): Promise<void> {
  const rows = await db.query<{ bot_status: string }>(`select bot_status from telegram_groups where id = $1`, [id]);
  if (!rows.length) throw new DomainError("گروه پیدا نشد.");
  if (active && ["left", "kicked"].includes(rows[0].bot_status)) throw new DomainError("ربات دیگر عضو این گروه نیست.");
  await db.query(`update telegram_groups set is_active = $2 where id = $1`, [id, active]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: active ? "group.activate" : "group.deactivate", entityType: "telegram_group", entityId: id });
}
