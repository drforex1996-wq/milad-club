import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

// ------------------------------------------------------------ job titles
export interface JobTitleRow {
  id: string;
  title: string;
  description: string | null;
  is_active: boolean;
  member_count: number;
}

export async function listJobTitles(db: Db, includeInactive = true): Promise<JobTitleRow[]> {
  return db.query<JobTitleRow>(
    `select j.id, j.title, j.description, j.is_active,
            (select count(*)::int from users u where u.job_title_id = j.id and u.deleted_at is null) as member_count
       from job_titles j
      where j.deleted_at is null and ($1 or j.is_active)
      order by j.sort_order, j.title`,
    [includeInactive],
  );
}

export async function createJobTitle(db: Db, title: string, description: string | null, actorId: string | null): Promise<string> {
  return db.tx(async (tx) => {
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into job_titles (title, description) values ($1, $2) returning id`, [title, description],
    );
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "job_title.create", entityType: "job_title", entityId: id, next: { title, description } });
    return id;
  });
}

export async function updateJobTitle(db: Db, id: string, patch: { title: string; description: string | null; isActive: boolean }, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [before] = await tx.query<{ title: string; description: string | null; is_active: boolean }>(
      `select title, description, is_active from job_titles where id = $1 and deleted_at is null for update`, [id],
    );
    if (!before) throw new DomainError("عنوان شغلی پیدا نشد.");
    await tx.query(`update job_titles set title = $2, description = $3, is_active = $4 where id = $1`, [id, patch.title, patch.description, patch.isActive]);
    await writeAudit(tx, {
      actorUserId: actorId, actorType: "admin", action: "job_title.update", entityType: "job_title", entityId: id,
      previous: before, next: { title: patch.title, description: patch.description, is_active: patch.isActive },
    });
  });
}

export async function deleteJobTitle(db: Db, id: string, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [row] = await tx.query<{ title: string; n: number }>(
      `select j.title, (select count(*)::int from users u where u.job_title_id = j.id and u.deleted_at is null) as n
         from job_titles j where j.id = $1 and j.deleted_at is null for update`, [id],
    );
    if (!row) throw new DomainError("عنوان شغلی پیدا نشد.");
    if (row.n > 0) throw new DomainError(`این عنوان به ${row.n} عضو اختصاص دارد. ابتدا عنوان آن‌ها را تغییر دهید یا عنوان را غیرفعال کنید.`);
    await tx.query(`update job_titles set deleted_at = now(), is_active = false where id = $1`, [id]);
    await tx.query(`delete from feature_assignments where job_title_id = $1`, [id]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "job_title.delete", entityType: "job_title", entityId: id, previous: { title: row.title } });
  });
}

// ------------------------------------------------------------- platforms
export interface PlatformRow {
  id: string;
  key: string;
  name: string;
  is_active: boolean;
  sort_order: number;
  member_count: number;
}

export async function listPlatforms(db: Db, includeInactive = true): Promise<PlatformRow[]> {
  return db.query<PlatformRow>(
    `select p.id, p.key, p.name, p.is_active, p.sort_order,
            (select count(*)::int from user_platforms up join users u on u.id = up.user_id
              where up.platform_id = p.id and u.deleted_at is null) as member_count
       from platforms p where p.deleted_at is null and ($1 or p.is_active)
      order by p.sort_order, p.name`,
    [includeInactive],
  );
}

export async function createPlatform(db: Db, key: string, name: string, actorId: string | null): Promise<string> {
  return db.tx(async (tx) => {
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into platforms (key, name, sort_order)
       values ($1, $2, coalesce((select max(sort_order) + 1 from platforms where deleted_at is null), 1)) returning id`,
      [key, name],
    );
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "platform.create", entityType: "platform", entityId: id, next: { key, name } });
    return id;
  });
}

export async function updatePlatform(db: Db, id: string, patch: { name: string; isActive: boolean; sortOrder: number }, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [before] = await tx.query<{ name: string; is_active: boolean; sort_order: number }>(
      `select name, is_active, sort_order from platforms where id = $1 and deleted_at is null for update`, [id],
    );
    if (!before) throw new DomainError("پلتفرم پیدا نشد.");
    await tx.query(`update platforms set name = $2, is_active = $3, sort_order = $4 where id = $1`, [id, patch.name, patch.isActive, patch.sortOrder]);
    await writeAudit(tx, {
      actorUserId: actorId, actorType: "admin", action: "platform.update", entityType: "platform", entityId: id,
      previous: before, next: { name: patch.name, is_active: patch.isActive, sort_order: patch.sortOrder },
    });
  });
}
