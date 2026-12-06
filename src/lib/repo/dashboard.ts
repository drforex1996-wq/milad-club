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
