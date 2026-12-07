import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

export interface FeatureRow {
  key: string;
  name_fa: string;
  description_fa: string;
  category: string;
  phase: number;
  is_core: boolean;
  enabled: boolean;
  effective: boolean;
  depends_on: string[];
  assignment_count: number;
  updated_at: string | Date;
}

export async function listFeatures(db: Db): Promise<FeatureRow[]> {
  return db.query<FeatureRow>(
    `select f.key, f.name_fa, f.description_fa, f.category, f.phase, f.is_core, f.enabled,
            feature_enabled_for(f.key, null) as effective, f.depends_on,
            (select count(*)::int from feature_assignments a where a.feature_key = f.key) as assignment_count,
            f.updated_at
       from feature_flags f order by f.sort_order, f.key`,
  );
}

export interface AssignmentRow {
  id: string;
  feature_key: string;
  target_type: "job_title" | "user";
  target_id: string;
  target_name: string;
  enabled: boolean;
}

export async function listAssignments(db: Db, featureKey: string): Promise<AssignmentRow[]> {
  return db.query<AssignmentRow>(
    `select a.id, a.feature_key, a.target_type,
            coalesce(a.user_id, a.job_title_id)::text as target_id,
            coalesce(u.full_name, j.title) as target_name, a.enabled
       from feature_assignments a
       left join users u on u.id = a.user_id
       left join job_titles j on j.id = a.job_title_id
      where a.feature_key = $1
      order by a.target_type, target_name`,
    [featureKey],
  );
}

export async function enabledFeaturesFor(db: Db, userId: string): Promise<string[]> {
  const rows = await db.query<{ key: string }>(`select k as key from enabled_features_for($1::uuid) k`, [userId]);
  return rows.map((r) => r.key);
}

export async function isFeatureEnabled(db: Db, key: string, userId: string | null): Promise<boolean> {
  const [row] = await db.query<{ on: boolean }>(`select feature_enabled_for($1, $2::uuid) as on`, [key, userId]);
  return !!row?.on;
}

export async function setFeatureEnabled(db: Db, key: string, enabled: boolean, actorId: string | null, reason?: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [row] = await tx.query<{ enabled: boolean; is_core: boolean }>(
      `select enabled, is_core from feature_flags where key = $1 for update`, [key],
    );
    if (!row) throw new DomainError("قابلیت پیدا نشد.");
    if (row.is_core && !enabled) throw new DomainError("قابلیت‌های پایه‌ای و امنیتی قابل غیرفعال‌سازی نیستند.");
    if (row.enabled === enabled) return;
    await tx.query(`update feature_flags set enabled = $2, updated_by = $3 where key = $1`, [key, enabled, actorId]);
    await writeAudit(tx, {
      actorUserId: actorId, actorType: "admin", action: enabled ? "feature.enable" : "feature.disable",
      entityType: "feature", entityId: key, previous: { enabled: row.enabled }, next: { enabled }, reason,
    });
  });
}

export async function upsertAssignment(
  db: Db,
  key: string,
  target: { type: "job_title" | "user"; id: string },
  enabled: boolean,
  actorId: string | null,
): Promise<void> {
  await db.tx(async (tx) => {
    const [flag] = await tx.query<{ is_core: boolean }>(`select is_core from feature_flags where key = $1`, [key]);
    if (!flag) throw new DomainError("قابلیت پیدا نشد.");
    if (flag.is_core) throw new DomainError("قابلیت‌های پایه‌ای برای همه فعال‌اند و تنظیم جداگانه ندارند.");

    const table = target.type === "user" ? "users" : "job_titles";
    const exists = await tx.query(`select 1 from ${table} where id = $1 and deleted_at is null`, [target.id]);
    if (!exists.length) throw new DomainError(target.type === "user" ? "عضو پیدا نشد." : "عنوان شغلی پیدا نشد.");

    const col = target.type === "user" ? "user_id" : "job_title_id";
    const [before] = await tx.query<{ enabled: boolean }>(
      `select enabled from feature_assignments where feature_key = $1 and ${col} = $2`, [key, target.id],
    );
    if (before) {
      await tx.query(`update feature_assignments set enabled = $3 where feature_key = $1 and ${col} = $2`, [key, target.id, enabled]);
    } else {
      await tx.query(
        `insert into feature_assignments (feature_key, target_type, ${col}, enabled, created_by) values ($1, $2, $3, $4, $5)`,
        [key, target.type, target.id, enabled, actorId],
      );
    }
    await writeAudit(tx, {
      actorUserId: actorId, actorType: "admin", action: "feature.assign", entityType: "feature", entityId: key,
      previous: before ? { target, enabled: before.enabled } : null, next: { target, enabled },
    });
  });
}

export async function deleteAssignment(db: Db, id: string, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const rows = await tx.query<{ feature_key: string; target_type: string; user_id: string | null; job_title_id: string | null; enabled: boolean }>(
      `delete from feature_assignments where id = $1 returning feature_key, target_type, user_id, job_title_id, enabled`, [id],
    );
    if (!rows.length) throw new DomainError("تنظیم پیدا نشد.");
    const r = rows[0];
    await writeAudit(tx, {
      actorUserId: actorId, actorType: "admin", action: "feature.unassign", entityType: "feature", entityId: r.feature_key,
      previous: { target: { type: r.target_type, id: r.user_id ?? r.job_title_id }, enabled: r.enabled },
    });
  });
}
