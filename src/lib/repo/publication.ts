import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

export type PubStatus = "published" | "not_published" | "published_late" | "rescheduled" | "not_planned";

export const PUB_STATUSES: { value: PubStatus; label: string; emoji: string }[] = [
  { value: "published", label: "منتشر شد", emoji: "✅" },
  { value: "not_published", label: "منتشر نشد", emoji: "❌" },
  { value: "published_late", label: "با تأخیر منتشر شد", emoji: "⏰" },
  { value: "rescheduled", label: "تغییر برنامه", emoji: "🔄" },
  { value: "not_planned", label: "برنامه انتشار نداشتیم", emoji: "🚫" },
];

export const PUB_REASONS: { value: string; label: string }[] = [
  { value: "not_ready", label: "محتوا آماده نبود" },
  { value: "no_approval", label: "تأیید مدیر دریافت نشد" },
  { value: "technical", label: "مشکل فنی وجود داشت" },
  { value: "publisher_unavailable", label: "مسئول انتشار در دسترس نبود" },
  { value: "plan_changed", label: "برنامه تغییر کرد" },
  { value: "other", label: "سایر دلایل" },
];

export const pubLabel = (s: string | null) => (s ? PUB_STATUSES.find((x) => x.value === s)?.label ?? s : "گزارش نشده");

export interface PubSlot {
  content_id: string;
  title: string;
  publish_date: string;
  publish_time: string | null;
  platform_id: string;
  platform: string;
  publisher_id: string | null;
  publisher: string | null;
  stage: string;
  status: PubStatus | null;
  reason: string | null;
  post_url: string | null;
  reported_by_name: string | null;
  reported_at: string | Date | null;
}

/** Every planned (content × platform) on a date range, with its report if any. */
export async function publicationSlots(db: Db, from: string, to: string, f: { platformId?: string; userId?: string } = {}): Promise<PubSlot[]> {
  return db.query<PubSlot>(
    `select c.id as content_id, c.title, c.publish_date::text as publish_date,
            to_char(coalesce(x.publish_time, c.publish_time), 'HH24:MI') as publish_time,
            p.id as platform_id, p.name as platform, c.publisher_id, pu.full_name as publisher, c.stage,
            pr.status, pr.reason, pr.post_url, rb.full_name as reported_by_name, pr.reported_at
       from content_items c
       join content_platforms x on x.content_id = c.id
       join platforms p on p.id = x.platform_id
       left join users pu on pu.id = c.publisher_id
       left join publication_records pr on pr.content_id = c.id and pr.platform_id = p.id
       left join users rb on rb.id = pr.reported_by
      where c.deleted_at is null and c.status <> 'cancelled' and c.publish_date between $1::date and $2::date
        and ($3::uuid is null or p.id = $3)
        and ($4::uuid is null or c.publisher_id = $4
             or (c.publisher_id is null and exists (select 1 from user_platforms up where up.user_id = $4 and up.platform_id = p.id)))
      order by c.publish_date, publish_time nulls last, p.sort_order, c.title`,
    [from, to, f.platformId ?? null, f.userId ?? null],
  );
}

/** Is this member responsible for reporting this slot? (publisher, or platform owner when no publisher) */
export async function canReport(db: Db, userId: string, contentId: string, platformId: string): Promise<boolean> {
  const [r] = await db.query<{ ok: boolean }>(
    `select (c.publisher_id = $1
             or (c.publisher_id is null and exists (select 1 from user_platforms up where up.user_id = $1 and up.platform_id = $3))
             or exists (select 1 from users u where u.id = $1 and u.role = 'ADMIN')) as ok
       from content_items c join content_platforms x on x.content_id = c.id and x.platform_id = $3
      where c.id = $2 and c.deleted_at is null`, [userId, contentId, platformId]);
  return !!r?.ok;
}

export interface ReportPublication {
  contentId: string;
  platformId: string;
  status: PubStatus;
  reason?: string | null;
  reasonText?: string | null;
  postUrl?: string | null;
}

export async function linkRequired(db: Db): Promise<boolean> {
  const [r] = await db.query<{ value: unknown }>(`select value from system_settings where key = 'publication_link_required'`);
  return r?.value === true;
}

export async function recordPublication(db: Db, r: ReportPublication, actor: { userId: string; isAdmin: boolean }): Promise<void> {
  if (!PUB_STATUSES.some((s) => s.value === r.status)) throw new DomainError("وضعیت نامعتبر است.");
  if (r.status === "not_published" && !PUB_REASONS.some((x) => x.value === r.reason)) throw new DomainError("دلیل منتشر نشدن را انتخاب کنید.");
  if (r.postUrl && !/^https?:\/\/\S+$/i.test(r.postUrl)) throw new DomainError("لینک پست نامعتبر است.");
  if (!(await canReport(db, actor.userId, r.contentId, r.platformId))) throw new DomainError("ثبت وضعیت انتشار این مورد بر عهده شما نیست.");
  await db.tx(async (tx) => {
    const [prev] = await tx.query<{ status: string; post_url: string | null }>(
      `select status, post_url from publication_records where content_id = $1 and platform_id = $2`, [r.contentId, r.platformId]);
    await tx.query(
      `insert into publication_records (content_id, platform_id, planned_date, status, reason, reason_text, post_url, published_at, reported_by, verified)
       select $1, $2, c.publish_date, $3, $4, $5, $6,
              case when $3 in ('published', 'published_late') then now() end, $7, $8
         from content_items c where c.id = $1
       on conflict (content_id, platform_id) where content_id is not null do update set
         status = excluded.status, reason = excluded.reason, reason_text = excluded.reason_text,
         post_url = coalesce(excluded.post_url, publication_records.post_url),
         published_at = case when excluded.status in ('published', 'published_late') then coalesce(publication_records.published_at, now()) end,
         reported_by = excluded.reported_by, reported_at = now(), verified = excluded.verified`,
      [r.contentId, r.platformId, r.status, r.status === "not_published" ? r.reason : null, r.reasonText?.slice(0, 1000) ?? null,
        r.postUrl ?? null, actor.userId, actor.isAdmin]);
    await writeAudit(tx, {
      actorUserId: actor.userId, actorType: actor.isAdmin ? "admin" : "member", action: "publication.record", entityType: "content", entityId: r.contentId,
      previous: prev ? { platform_id: r.platformId, ...prev } : null, next: { platform_id: r.platformId, status: r.status, reason: r.reason ?? null, post_url: r.postUrl ?? null },
    });
    // Content is done when every platform is published (on time or late) or marked not planned.
    await tx.query(
      `update content_items c set status = 'done'
        where c.id = $1 and c.status = 'active'
          and not exists (select 1 from content_platforms x left join publication_records pr on pr.content_id = x.content_id and pr.platform_id = x.platform_id
                           where x.content_id = c.id and (pr.status is null or pr.status not in ('published', 'published_late', 'not_planned')))`,
      [r.contentId]);
  });
}

export async function setPostUrl(db: Db, contentId: string, platformId: string, url: string, actor: { userId: string; isAdmin: boolean }): Promise<void> {
  if (!/^https?:\/\/\S+$/i.test(url)) throw new DomainError("لینک باید با http یا https شروع شود.");
  if (!(await canReport(db, actor.userId, contentId, platformId))) throw new DomainError("ثبت این مورد بر عهده شما نیست.");
  const rows = await db.query(`update publication_records set post_url = $3 where content_id = $1 and platform_id = $2 returning id`, [contentId, platformId, url.slice(0, 1000)]);
  if (!rows.length) throw new DomainError("ابتدا وضعیت انتشار را ثبت کنید.");
  await writeAudit(db, { actorUserId: actor.userId, actorType: actor.isAdmin ? "admin" : "member", action: "publication.link", entityType: "content", entityId: contentId, next: { platform_id: platformId, post_url: url } });
}

export async function recordOffCalendar(db: Db, r: { platformId: string; title: string; date: string; postUrl: string | null }, actor: { userId: string; isAdmin: boolean }): Promise<string> {
  const title = r.title.trim();
  if (title.length < 2 || title.length > 200) throw new DomainError("عنوان باید بین ۲ تا ۲۰۰ کاراکتر باشد.");
  if (r.postUrl && !/^https?:\/\/\S+$/i.test(r.postUrl)) throw new DomainError("لینک نامعتبر است.");
  const [p] = await db.query(`select 1 from platforms where id = $1 and deleted_at is null`, [r.platformId]);
  if (!p) throw new DomainError("پلتفرم پیدا نشد.");
  const [{ id }] = await db.query<{ id: string }>(
    `insert into publication_records (platform_id, planned_date, status, post_url, published_at, off_calendar_title, reported_by, verified)
     values ($1, $2::date, 'published', $3, now(), $4, $5, $6) returning id`,
    [r.platformId, r.date, r.postUrl, title, actor.userId, actor.isAdmin]);
  await writeAudit(db, { actorUserId: actor.userId, actorType: actor.isAdmin ? "admin" : "member", action: "publication.off_calendar", entityType: "publication", entityId: id, next: { title, platform_id: r.platformId, date: r.date } });
  return id;
}

export async function offCalendarRecords(db: Db, from: string, to: string): Promise<{ id: string; title: string; platform: string; planned_date: string; post_url: string | null; reported_by_name: string | null }[]> {
  return db.query(
    `select pr.id, pr.off_calendar_title as title, p.name as platform, pr.planned_date::text as planned_date, pr.post_url, u.full_name as reported_by_name
       from publication_records pr join platforms p on p.id = pr.platform_id left join users u on u.id = pr.reported_by
      where pr.content_id is null and pr.planned_date between $1::date and $2::date order by pr.planned_date desc`, [from, to]);
}

/** Per-platform counts. Unique content and publications are counted separately. */
export async function publicationSummary(db: Db, from: string, to: string): Promise<{
  platform_id: string; platform: string; planned: number; published: number; published_late: number;
  not_published: number; rescheduled: number; not_planned: number; unreported: number; off_calendar: number;
}[]> {
  return db.query(
    `select p.id as platform_id, p.name as platform,
            count(x.content_id)::int as planned,
            count(*) filter (where pr.status = 'published')::int as published,
            count(*) filter (where pr.status = 'published_late')::int as published_late,
            count(*) filter (where pr.status = 'not_published')::int as not_published,
            count(*) filter (where pr.status = 'rescheduled')::int as rescheduled,
            count(*) filter (where pr.status = 'not_planned')::int as not_planned,
            count(*) filter (where x.content_id is not null and pr.status is null)::int as unreported,
            (select count(*)::int from publication_records o where o.content_id is null and o.platform_id = p.id and o.planned_date between $1::date and $2::date) as off_calendar
       from platforms p
       left join (content_platforms x join content_items c on c.id = x.content_id and c.deleted_at is null and c.status <> 'cancelled'
                  and c.publish_date between $1::date and $2::date) on x.platform_id = p.id
       left join publication_records pr on pr.content_id = x.content_id and pr.platform_id = p.id
      where p.deleted_at is null
      group by p.id, p.name, p.sort_order order by p.sort_order`, [from, to]);
}
