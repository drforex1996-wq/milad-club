import type { Db } from "../db-types";
import type { BotStore, LinkedMember, RedeemResult } from "../telegram/bot";
import type { MemberProfile } from "../telegram/texts";
import { enabledFeaturesFor } from "./features";

export function createBotStore(db: Db): BotStore {
  return {
    async claimUpdate(updateId, kind, telegramUserId) {
      const [row] = await db.query<{ claimed: boolean }>(
        `select claim_telegram_update($1::bigint, $2, $3::bigint) as claimed`, [updateId, kind, telegramUserId],
      );
      return !!row?.claimed;
    },

    async finishUpdate(updateId, status, error) {
      await db.query(
        `update telegram_updates set status = $2, error = $3, processed_at = now() where update_id = $1::bigint`,
        [updateId, status, error ?? null],
      );
    },

    async findMemberByTelegramId(telegramUserId): Promise<LinkedMember | null> {
      const [row] = await db.query<{ user_id: string; full_name: string; role: LinkedMember["role"]; status: LinkedMember["status"]; can_edit_calendar: boolean }>(
        `select u.id as user_id, u.full_name, u.role, u.status, u.can_edit_calendar
           from telegram_accounts t join users u on u.id = t.user_id
          where t.telegram_user_id = $1::bigint and t.unlinked_at is null and u.deleted_at is null`,
        [telegramUserId],
      );
      return row ? { userId: row.user_id, fullName: row.full_name, role: row.role, status: row.status, canEditCalendar: row.can_edit_calendar } : null;
    },

    async redeemInvitation(tokenHash, user, chatId) {
      const [row] = await db.query<{ result: RedeemResult; user_id: string | null }>(
        `select result, user_id from redeem_invitation($1, $2::bigint, $3::bigint, $4, $5, $6, $7)`,
        [tokenHash, user.id, chatId, user.username ?? null, user.first_name ?? null, user.last_name ?? null, user.language_code ?? null],
      );
      return { result: row?.result ?? "invalid", userId: row?.user_id ?? null };
    },

    enabledFeatures: (userId) => enabledFeaturesFor(db, userId),

    async touchActivity(userId) {
      // At most one write per minute per member.
      await db.query(
        `update users set last_activity_at = now()
          where id = $1 and (last_activity_at is null or last_activity_at < now() - interval '1 minute')`,
        [userId],
      );
    },

    async setBlocked(telegramUserId, blocked) {
      await db.query(
        `update telegram_accounts set is_blocked = $2, blocked_at = case when $2 then now() else null end
          where telegram_user_id = $1::bigint and unlinked_at is null and is_blocked <> $2`,
        [telegramUserId, blocked],
      );
    },

    async getProfile(userId): Promise<MemberProfile | null> {
      const [row] = await db.query<{
        full_name: string; role: MemberProfile["role"]; job_title: string | null; manager_name: string | null;
        work_days: number[]; work_start: string; work_end: string; warmup_time: string; checkout_time: string;
        platforms: string[]; joined_at: string;
      }>(
        `select u.full_name, u.role, j.title as job_title, m.full_name as manager_name, u.work_days,
                u.work_start::text as work_start, u.work_end::text as work_end,
                to_char(effective_schedule_time('daily_warmup', u.id), 'HH24:MI') as warmup_time,
                to_char(effective_schedule_time('daily_checkout', u.id), 'HH24:MI') as checkout_time,
                coalesce((select array_agg(p.name order by p.sort_order) from user_platforms up
                           join platforms p on p.id = up.platform_id
                          where up.user_id = u.id and p.deleted_at is null and p.is_active), '{}') as platforms,
                u.joined_at::text as joined_at
           from users u
           left join job_titles j on j.id = u.job_title_id
           left join users m on m.id = u.manager_id
          where u.id = $1 and u.deleted_at is null`,
        [userId],
      );
      if (!row) return null;
      return {
        fullName: row.full_name, role: row.role, jobTitle: row.job_title, managerName: row.manager_name,
        workDays: row.work_days, workStart: row.work_start, workEnd: row.work_end,
        warmupTime: row.warmup_time, checkoutTime: row.checkout_time, platforms: row.platforms,
        joinedAt: row.joined_at,
      };
    },
  };
}
