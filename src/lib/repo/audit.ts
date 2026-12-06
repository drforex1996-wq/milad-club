import type { Db } from "../db-types";

export type ActorType = "admin" | "member" | "system" | "bot";

export interface AuditEntry {
  actorUserId: string | null;
  actorType: ActorType;
  action: string;
  entityType: string;
  entityId?: string | null;
  previous?: unknown;
  next?: unknown;
  reason?: string | null;
  ip?: string | null;
}

export async function writeAudit(db: Db, e: AuditEntry): Promise<void> {
  await db.query(
    `insert into audit_logs (actor_user_id, actor_type, action, entity_type, entity_id, previous_value, new_value, reason, ip)
     values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
    [
      e.actorUserId, e.actorType, e.action, e.entityType, e.entityId ?? null,
      e.previous === undefined ? null : JSON.stringify(e.previous),
      e.next === undefined ? null : JSON.stringify(e.next),
      e.reason ?? null, e.ip ?? null,
    ],
  );
}

/** Keep only the keys whose values differ. Returns null when nothing changed. */
export function diff<T extends Record<string, unknown>>(before: T, after: T): { previous: Partial<T>; next: Partial<T> } | null {
  const previous: Partial<T> = {};
  const next: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
      previous[key] = before[key];
      next[key] = after[key];
    }
  }
  return Object.keys(next).length ? { previous, next } : null;
}

export interface AuditRow {
  id: number;
  actor_name: string | null;
  actor_type: ActorType;
  action: string;
  entity_type: string;
  entity_id: string | null;
  previous_value: unknown;
  new_value: unknown;
  reason: string | null;
  created_at: string | Date;
}

export async function listAudit(
  db: Db,
  opts: { limit?: number; offset?: number; action?: string; entityId?: string } = {},
): Promise<AuditRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  return db.query<AuditRow>(
    `select a.id, u.full_name as actor_name, a.actor_type, a.action, a.entity_type, a.entity_id,
            a.previous_value, a.new_value, a.reason, a.created_at
       from audit_logs a left join users u on u.id = a.actor_user_id
      where ($1::text is null or a.action like $1 || '%')
        and ($2::text is null or a.entity_id = $2)
      order by a.id desc
      limit $3 offset $4`,
    [opts.action || null, opts.entityId || null, limit, Math.max(opts.offset ?? 0, 0)],
  );
}
