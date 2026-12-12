import type { Db } from "../db-types";
import { DomainError } from "../errors";
import type { MemberInput } from "../members/validation";
import { diff, writeAudit } from "./audit";
import { intArray, uuidArray } from "./sql-values";

export interface MemberListRow {
  id: string;
  full_name: string;
  role: "ADMIN" | "TEAM_MEMBER";
  status: "active" | "inactive";
  job_title: string | null;
  telegram_username: string | null;
  telegram_linked: boolean;
  telegram_blocked: boolean;
  last_activity_at: string | Date | null;
  joined_at: string | Date;
}

export interface MemberFilters {
  q?: string;
  status?: "active" | "inactive";
  role?: "ADMIN" | "TEAM_MEMBER";
  jobTitleId?: string;
  telegram?: "linked" | "unlinked";
  limit?: number;
  offset?: number;
}

export async function listMembers(db: Db, f: MemberFilters = {}): Promise<{ rows: MemberListRow[]; total: number }> {
  const params = [
    f.q ? `%${f.q.toLowerCase().replace(/[%_\\]/g, (c) => "\\" + c)}%` : null,
    f.status ?? null,
    f.role ?? null,
    f.jobTitleId ?? null,
    f.telegram ?? null,
  ];
  const where = `
      u.deleted_at is null
      and ($1::text is null or lower(u.full_name) like $1 or lower(coalesce(t.username, '')) like $1 or lower(coalesce(u.email::text, '')) like $1)
      and ($2::text is null or u.status = $2)
      and ($3::text is null or u.role = $3)
      and ($4::uuid is null or u.job_title_id = $4)
      and ($5::text is null or ($5 = 'linked') = (t.id is not null))`;
  const from = `from users u
      left join job_titles j on j.id = u.job_title_id
      left join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null`;
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const rows = await db.query<MemberListRow>(
    `select u.id, u.full_name, u.role, u.status, j.title as job_title,
            t.username as telegram_username, (t.id is not null) as telegram_linked,
            coalesce(t.is_blocked, false) as telegram_blocked,
            u.last_activity_at, u.joined_at
       ${from} where ${where}
      order by u.status, u.full_name
      limit ${limit} offset ${Math.max(f.offset ?? 0, 0)}`,
    params,
  );
  const [{ count }] = await db.query<{ count: number }>(`select count(*)::int as count ${from} where ${where}`, params);
  return { rows, total: count };
}

export interface MemberDetail {
  id: string;
  full_name: string;
  avatar_url: string | null;
  role: "ADMIN" | "TEAM_MEMBER";
  job_title_id: string | null;
  job_title: string | null;
  responsibilities: string | null;
  manager_id: string | null;
  manager_name: string | null;
  email: string | null;
  has_password: boolean;
  work_days: number[];
  work_start: string;
  work_end: string;
  warmup_time: string | null;
  checkout_time: string | null;
  midday_time: string | null;
  status: "active" | "inactive";
  can_send_media: boolean;
  can_edit_calendar: boolean;
  can_broadcast: boolean;
  joined_at: string | Date;
  last_activity_at: string | Date | null;
  created_at: string | Date;
  platform_ids: string[];
  platform_names: string[];
  telegram_user_id: number | null;
  telegram_username: string | null;
  telegram_linked_at: string | Date | null;
  telegram_blocked: boolean;
}

export async function getMember(db: Db, id: string): Promise<MemberDetail | null> {
  const rows = await db.query<MemberDetail>(
    `select u.id, u.full_name, u.avatar_url, u.role, u.job_title_id, j.title as job_title,
            u.responsibilities, u.manager_id, m.full_name as manager_name, u.email::text as email,
            (u.password_hash is not null) as has_password,
            u.work_days, u.work_start::text as work_start, u.work_end::text as work_end,
            to_char(u.warmup_time, 'HH24:MI') as warmup_time, to_char(u.checkout_time, 'HH24:MI') as checkout_time,
            to_char(u.midday_time, 'HH24:MI') as midday_time, u.status, u.can_send_media, u.can_edit_calendar, u.can_broadcast, u.joined_at, u.last_activity_at, u.created_at,
            coalesce((select array_agg(p.id::text order by p.sort_order) from user_platforms up join platforms p on p.id = up.platform_id where up.user_id = u.id), '{}') as platform_ids,
            coalesce((select array_agg(p.name order by p.sort_order) from user_platforms up join platforms p on p.id = up.platform_id where up.user_id = u.id and p.deleted_at is null), '{}') as platform_names,
            t.telegram_user_id, t.username as telegram_username, t.linked_at as telegram_linked_at,
            coalesce(t.is_blocked, false) as telegram_blocked
       from users u
       left join job_titles j on j.id = u.job_title_id
       left join users m on m.id = u.manager_id
       left join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null
      where u.id = $1 and u.deleted_at is null`,
    [id],
  );
  return rows[0] ?? null;
}

/** Comparable snapshot used for audit diffs. */
function snapshot(m: MemberDetail | MemberInput): Record<string, unknown> {
  if ("fullName" in m) {
    return {
      full_name: m.fullName, avatar_url: m.avatarUrl, role: m.role, job_title_id: m.jobTitleId,
      responsibilities: m.responsibilities, manager_id: m.managerId, email: m.email,
      work_days: m.workDays, work_start: m.workStart, work_end: m.workEnd,
      warmup_time: m.warmupTime, checkout_time: m.checkoutTime, midday_time: m.middayTime,
      platform_ids: [...m.platformIds].sort(), can_send_media: m.canSendMedia, can_edit_calendar: m.canEditCalendar, can_broadcast: m.canBroadcast,
    };
  }
  return {
    full_name: m.full_name, avatar_url: m.avatar_url, role: m.role, job_title_id: m.job_title_id,
    responsibilities: m.responsibilities, manager_id: m.manager_id, email: m.email,
    work_days: m.work_days, work_start: m.work_start.slice(0, 5), work_end: m.work_end.slice(0, 5),
    warmup_time: m.warmup_time, checkout_time: m.checkout_time, midday_time: m.midday_time,
    platform_ids: [...m.platform_ids].sort(), can_send_media: m.can_send_media, can_edit_calendar: m.can_edit_calendar, can_broadcast: m.can_broadcast,
  };
}

async function assertReferences(db: Db, input: MemberInput, selfId?: string) {
  if (input.jobTitleId) {
    const r = await db.query(`select 1 from job_titles where id = $1 and deleted_at is null`, [input.jobTitleId]);
    if (!r.length) throw new DomainError("عنوان شغلی انتخاب‌شده وجود ندارد.");
  }
  if (input.managerId) {
    const r = await db.query(`select 1 from users where id = $1 and deleted_at is null`, [input.managerId]);
    if (!r.length) throw new DomainError("مدیر مستقیم انتخاب‌شده وجود ندارد.");
    if (selfId) {
      // Refuse management cycles: walk up from the proposed manager.
      const cycle = await db.query(
        `with recursive chain(id, depth) as (
           select $1::uuid, 0
           union all
           select u.manager_id, c.depth + 1 from chain c join users u on u.id = c.id
            where u.manager_id is not null and c.depth < 50)
         select 1 from chain where id = $2::uuid limit 1`,
        [input.managerId, selfId],
      );
      if (cycle.length) throw new DomainError("این انتخاب باعث چرخه در زنجیره مدیریت می‌شود.");
    }
  }
  if (input.platformIds.length) {
    const r = await db.query<{ n: number }>(
      `select count(*)::int as n from platforms where id = any($1::uuid[]) and deleted_at is null`,
      [uuidArray(input.platformIds)],
    );
    if (r[0].n !== input.platformIds.length) throw new DomainError("یکی از پلتفرم‌ها وجود ندارد.");
  }
}

async function activeAdminCount(db: Db, excludeId?: string): Promise<number> {
  const [{ n }] = await db.query<{ n: number }>(
    `select count(*)::int as n from users where role = 'ADMIN' and status = 'active' and deleted_at is null and ($1::uuid is null or id <> $1)`,
    [excludeId ?? null],
  );
  return n;
}

export async function createMember(db: Db, input: MemberInput, actorId: string | null): Promise<string> {
  return db.tx(async (tx) => {
    await assertReferences(tx, input);
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into users (full_name, avatar_url, role, job_title_id, responsibilities, manager_id, email,
                          work_days, work_start, work_end, warmup_time, checkout_time, can_send_media, can_broadcast, midday_time, can_edit_calendar)
       values ($1, $2, $3, $4, $5, $6, $7, $8::smallint[], $9::time, $10::time, $11::time, $12::time, $13, $14, $15::time, $16)
       returning id`,
      [
        input.fullName, input.avatarUrl, input.role, input.jobTitleId, input.responsibilities, input.managerId, input.email,
        intArray(input.workDays), input.workStart, input.workEnd, input.warmupTime, input.checkoutTime,
        input.canSendMedia, input.canBroadcast, input.middayTime, input.canEditCalendar ?? false,
      ],
    );
    if (input.platformIds.length) {
      await tx.query(
        `insert into user_platforms (user_id, platform_id) select $1, unnest($2::uuid[])`,
        [id, uuidArray(input.platformIds)],
      );
    }
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "member.create", entityType: "user", entityId: id, next: snapshot(input) });
    return id;
  });
}

export async function updateMember(db: Db, id: string, input: MemberInput, actorId: string | null, reason?: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const before = await getMember(tx, id);
    if (!before) throw new DomainError("عضو پیدا نشد.");
    await assertReferences(tx, input, id);

    if (before.role === "ADMIN" && input.role !== "ADMIN" && before.status === "active" && (await activeAdminCount(tx, id)) === 0) {
      throw new DomainError("دست‌کم یک ادمین فعال باید باقی بماند.");
    }
    if (actorId === id && input.role !== "ADMIN") {
      throw new DomainError("نمی‌توانید نقش ادمین را از خودتان بگیرید.");
    }

    await tx.query(
      `update users set full_name = $2, avatar_url = $3, role = $4, job_title_id = $5, responsibilities = $6,
              manager_id = $7, email = $8::citext, work_days = $9::smallint[], work_start = $10::time, work_end = $11::time,
              warmup_time = $12::time, checkout_time = $13::time, can_send_media = $14, can_broadcast = $15, midday_time = $16::time, can_edit_calendar = $17,
              password_hash = case when $4 = 'ADMIN' and lower($8::text) is not distinct from lower(email::text) then password_hash else null end
        where id = $1`,
      [
        id, input.fullName, input.avatarUrl, input.role, input.jobTitleId, input.responsibilities, input.managerId, input.email,
        intArray(input.workDays), input.workStart, input.workEnd, input.warmupTime, input.checkoutTime,
        input.canSendMedia, input.canBroadcast, input.middayTime, input.canEditCalendar ?? false,
      ],
    );
    await tx.query(`delete from user_platforms where user_id = $1`, [id]);
    if (input.platformIds.length) {
      await tx.query(`insert into user_platforms (user_id, platform_id) select $1, unnest($2::uuid[])`, [id, uuidArray(input.platformIds)]);
    }

    // Losing admin rights, or a new login email, ends panel sessions.
    if (before.role === "ADMIN" && (input.role !== "ADMIN" || input.email !== before.email)) {
      await tx.query(`update admin_sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    }

    const changes = diff(snapshot(before), snapshot(input));
    if (changes) {
      const action = changes.next.role !== undefined ? "member.role_change" : "member.update";
      await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action, entityType: "user", entityId: id, previous: changes.previous, next: changes.next, reason });
    }
  });
}

export async function setMemberStatus(db: Db, id: string, status: "active" | "inactive", actorId: string | null, reason?: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const before = await getMember(tx, id);
    if (!before) throw new DomainError("عضو پیدا نشد.");
    if (before.status === status) return;
    if (status === "inactive") {
      if (actorId === id) throw new DomainError("نمی‌توانید حساب خودتان را غیرفعال کنید.");
      if (before.role === "ADMIN" && (await activeAdminCount(tx, id)) === 0) throw new DomainError("دست‌کم یک ادمین فعال باید باقی بماند.");
      // Stop future access: open invitations and panel sessions end now.
      await tx.query(`update invitations set revoked_at = now(), revoked_by = $2 where user_id = $1 and revoked_at is null and use_count < max_uses`, [id, actorId]);
      await tx.query(`update admin_sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    }
    await tx.query(`update users set status = $2 where id = $1`, [id, status]);
    await writeAudit(tx, {
      actorUserId: actorId, actorType: "admin", action: status === "inactive" ? "member.deactivate" : "member.activate",
      entityType: "user", entityId: id, previous: { status: before.status }, next: { status }, reason,
    });
  });
}

/** Soft delete: the record and its history stay; the member disappears from lists and loses all access. */
export async function deleteMember(db: Db, id: string, actorId: string | null, reason: string): Promise<void> {
  await db.tx(async (tx) => {
    const before = await getMember(tx, id);
    if (!before) throw new DomainError("عضو پیدا نشد.");
    if (actorId === id) throw new DomainError("نمی‌توانید حساب خودتان را حذف کنید.");
    if (before.role === "ADMIN" && before.status === "active" && (await activeAdminCount(tx, id)) === 0) {
      throw new DomainError("دست‌کم یک ادمین فعال باید باقی بماند.");
    }
    await tx.query(`update invitations set revoked_at = now(), revoked_by = $2 where user_id = $1 and revoked_at is null and use_count < max_uses`, [id, actorId]);
    await tx.query(`update admin_sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    await tx.query(`update telegram_accounts set unlinked_at = now(), unlinked_reason = 'member deleted' where user_id = $1 and unlinked_at is null`, [id]);
    await tx.query(`update users set status = 'inactive', deleted_at = now(), password_hash = null where id = $1`, [id]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "member.delete", entityType: "user", entityId: id, previous: snapshot(before), reason });
  });
}

export async function unlinkTelegram(db: Db, id: string, actorId: string | null, reason: string): Promise<void> {
  await db.tx(async (tx) => {
    const rows = await tx.query<{ telegram_user_id: number }>(
      `update telegram_accounts set unlinked_at = now(), unlinked_reason = $2
        where user_id = $1 and unlinked_at is null returning telegram_user_id`,
      [id, reason],
    );
    if (!rows.length) throw new DomainError("این عضو به تلگرام متصل نیست.");
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "telegram.unlink", entityType: "user", entityId: id, previous: { telegram_user_id: rows[0].telegram_user_id }, reason });
  });
}

export async function setPassword(db: Db, id: string, passwordHash: string, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const rows = await tx.query(
      `update users set password_hash = $2 where id = $1 and role = 'ADMIN' and email is not null and deleted_at is null returning id`,
      [id, passwordHash],
    );
    if (!rows.length) throw new DomainError("رمز عبور فقط برای ادمین دارای ایمیل قابل تنظیم است.");
    await tx.query(`update admin_sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "member.password_set", entityType: "user", entityId: id });
  });
}

/** Options for select boxes. */
export async function memberOptions(db: Db): Promise<{ id: string; full_name: string }[]> {
  return db.query(`select id, full_name from users where deleted_at is null and status = 'active' order by full_name`);
}
