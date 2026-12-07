import type { Db } from "../db-types";

export interface DashboardStats {
  active_members: number;
  inactive_members: number;
  admins: number;
  linked: number;
  unlinked_active: number;
  blocked: number;
  open_invitations: number;
  job_titles: number;
  enabled_features: number;
  failed_updates_24h: number;
}

export async function getDashboardStats(db: Db): Promise<DashboardStats> {
  const [row] = await db.query<DashboardStats>(
    `select
       (select count(*)::int from users where deleted_at is null and status = 'active') as active_members,
       (select count(*)::int from users where deleted_at is null and status = 'inactive') as inactive_members,
       (select count(*)::int from users where deleted_at is null and status = 'active' and role = 'ADMIN') as admins,
       (select count(*)::int from telegram_accounts t join users u on u.id = t.user_id
         where t.unlinked_at is null and u.deleted_at is null and u.status = 'active') as linked,
       (select count(*)::int from users u where u.deleted_at is null and u.status = 'active'
         and not exists (select 1 from telegram_accounts t where t.user_id = u.id and t.unlinked_at is null)) as unlinked_active,
       (select count(*)::int from telegram_accounts where unlinked_at is null and is_blocked) as blocked,
       (select count(*)::int from invitations where revoked_at is null and use_count < max_uses and expires_at > now()) as open_invitations,
       (select count(*)::int from job_titles where deleted_at is null and is_active) as job_titles,
       (select count(*)::int from feature_flags where feature_enabled_for(key, null)) as enabled_features,
       (select count(*)::int from telegram_updates where status = 'failed' and received_at > now() - interval '24 hours') as failed_updates_24h`,
  );
  return row;
}

export interface AttentionItem {
  kind: "unlinked" | "blocked" | "failed_update";
  id: string;
  title: string;
  detail: string;
}

/** Things an admin should look at, newest first. Phase 1: onboarding and bot health. */
export async function getAttentionItems(db: Db): Promise<AttentionItem[]> {
  const unlinked = await db.query<{ id: string; full_name: string; has_open: boolean }>(
    `select u.id, u.full_name,
            exists (select 1 from invitations i where i.user_id = u.id and i.revoked_at is null and i.use_count < i.max_uses and i.expires_at > now()) as has_open
       from users u
      where u.deleted_at is null and u.status = 'active'
        and not exists (select 1 from telegram_accounts t where t.user_id = u.id and t.unlinked_at is null)
      order by u.created_at desc limit 10`,
  );
  const blocked = await db.query<{ id: string; full_name: string }>(
    `select u.id, u.full_name from telegram_accounts t join users u on u.id = t.user_id
      where t.unlinked_at is null and t.is_blocked and u.deleted_at is null order by t.blocked_at desc limit 10`,
  );
  const failed = await db.query<{ update_id: number; kind: string; error: string | null }>(
    `select update_id, kind, error from telegram_updates where status = 'failed'
      and received_at > now() - interval '24 hours' order by received_at desc limit 5`,
  );
  return [
    ...unlinked.map((u) => ({ kind: "unlinked" as const, id: u.id, title: u.full_name,
      detail: u.has_open ? "دعوت‌نامه ارسال شده؛ هنوز ربات را استارت نکرده است." : "هنوز دعوت‌نامه‌ای ساخته نشده است." })),
    ...blocked.map((u) => ({ kind: "blocked" as const, id: u.id, title: u.full_name, detail: "ربات را مسدود کرده است؛ پیام‌ها به او نمی‌رسد." })),
    ...failed.map((f) => ({ kind: "failed_update" as const, id: String(f.update_id), title: `خطای پردازش پیام تلگرام (${f.kind})`, detail: f.error ?? "" })),
  ];
}

export interface OpsStats {
  tasks_today: number; tasks_completed_today: number; tasks_overdue: number;
  content_today: number; published_today: number; awaiting_approval: number;
  reports_received: number; reports_missing: number; blockers_open: number;
  calendar_planned: number; calendar_done: number;
}

/** KPI cards (spec section 30). Missing data is never counted as zero achievement. */
export async function getOpsStats(db: Db, today: string, weekFrom: string, nowIso: string): Promise<OpsStats> {
  const [row] = await db.query<OpsStats>(
    `select
       (select count(*)::int from tasks where deleted_at is null and recurrence is null and status <> 'cancelled' and (deadline at time zone 'Asia/Tehran')::date = $1::date) as tasks_today,
       (select count(*)::int from tasks where deleted_at is null and recurrence is null and status = 'completed' and (completed_at at time zone 'Asia/Tehran')::date = $1::date) as tasks_completed_today,
       (select count(*)::int from tasks where deleted_at is null and recurrence is null and status not in ('completed', 'cancelled') and deadline < $3::timestamptz) as tasks_overdue,
       (select count(*)::int from content_items where deleted_at is null and status <> 'cancelled' and publish_date = $1::date) as content_today,
       (select count(distinct pr.content_id)::int from publication_records pr join content_items c on c.id = pr.content_id
         where c.publish_date = $1::date and pr.status in ('published', 'published_late')) as published_today,
       (select count(*)::int from content_items where deleted_at is null and status = 'active' and approval_status = 'pending') as awaiting_approval,
       (select count(*)::int from daily_reports where report_date = $1::date and status = 'submitted') as reports_received,
       (select count(*)::int from daily_reports where report_date = $1::date and status in ('pending', 'in_progress')) as reports_missing,
       (select count(*)::int from blockers where status = 'open') as blockers_open,
       (select count(*)::int from content_platforms x join content_items c on c.id = x.content_id
          left join publication_records pr on pr.content_id = x.content_id and pr.platform_id = x.platform_id
         where c.deleted_at is null and c.status <> 'cancelled' and c.publish_date between $2::date and $1::date
           and coalesce(pr.status, '') not in ('not_planned', 'rescheduled')) as calendar_planned,
       (select count(*)::int from publication_records pr join content_items c on c.id = pr.content_id
         where c.deleted_at is null and c.status <> 'cancelled' and c.publish_date between $2::date and $1::date
           and pr.status in ('published', 'published_late')) as calendar_done`,
    [today, weekFrom, nowIso]);
  return row;
}
