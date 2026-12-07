import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { DEFAULT_TEMPLATES, render, type TemplateKey } from "../messages/templates";
import { writeAudit } from "./audit";

export interface EnqueueInput {
  kind: string;
  userId?: string | null;
  chatId?: number | null;
  featureKey?: string | null;
  dedupeKey: string;
  payload?: Record<string, unknown>;
  runAt?: Date;
  createdBy?: string | null;
  maxAttempts?: number;
}

/** Inserts a job once per dedupe key. Returns true when a new job was created. */
export async function enqueue(db: Db, j: EnqueueInput): Promise<boolean> {
  const rows = await db.query(
    `insert into notification_jobs (kind, user_id, chat_id, feature_key, dedupe_key, payload, run_at, created_by, max_attempts)
     values ($1, $2, $3, $4, $5, $6::jsonb, coalesce($7::timestamptz, now()), $8, $9)
     on conflict (dedupe_key) do nothing returning id`,
    [j.kind, j.userId ?? null, j.chatId ?? null, j.featureKey ?? null, j.dedupeKey, JSON.stringify(j.payload ?? {}),
      j.runAt ? j.runAt.toISOString() : null, j.createdBy ?? null, j.maxAttempts ?? 5],
  );
  return rows.length > 0;
}

/** A ready-to-send text message for one member (payload.text is final HTML). */
export async function enqueueText(db: Db, userId: string, text: string, dedupeKey: string, opts: { featureKey?: string | null; createdBy?: string | null; kind?: string; runAt?: Date; buttons?: unknown } = {}): Promise<boolean> {
  return enqueue(db, {
    kind: opts.kind ?? "text", userId, featureKey: opts.featureKey ?? null, dedupeKey, runAt: opts.runAt,
    createdBy: opts.createdBy, payload: { text, ...(opts.buttons ? { buttons: opts.buttons } : {}) },
  });
}

// --------------------------------------------------------------- templates
export async function getTemplates(db: Db): Promise<Record<TemplateKey, string>> {
  const rows = await db.query<{ key: string; body: string }>(`select key, body from notification_templates`);
  const out = { ...DEFAULT_TEMPLATES } as Record<TemplateKey, string>;
  for (const r of rows) if (r.key in out) out[r.key as TemplateKey] = r.body;
  return out;
}

export async function renderTemplate(db: Db, key: TemplateKey, vars: Record<string, string | number | null | undefined>, cache?: Record<TemplateKey, string>): Promise<string> {
  const templates = cache ?? (await getTemplates(db));
  return render(templates[key], vars);
}

export async function saveTemplate(db: Db, key: TemplateKey, body: string | null, actorId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [prev] = await tx.query<{ body: string }>(`select body from notification_templates where key = $1`, [key]);
    if (body === null) await tx.query(`delete from notification_templates where key = $1`, [key]);
    else await tx.query(
      `insert into notification_templates (key, body, updated_by) values ($1, $2, $3)
       on conflict (key) do update set body = excluded.body, updated_by = excluded.updated_by`, [key, body, actorId]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "template.update", entityType: "template", entityId: key, previous: prev?.body ?? null, next: body });
  });
}

// --------------------------------------------------------- notification center
export interface JobRow {
  id: string;
  kind: string;
  user_id: string | null;
  user_name: string | null;
  feature_key: string | null;
  status: "pending" | "processing" | "sent" | "failed" | "cancelled" | "skipped";
  attempts: number;
  last_error: string | null;
  skip_reason: string | null;
  run_at: string | Date;
  sent_at: string | Date | null;
  created_at: string | Date;
  telegram_message_id: number | null;
  created_by_name: string | null;
  preview: string | null;
}

export async function listJobs(db: Db, f: { status?: string; kind?: string; userId?: string; limit?: number; offset?: number } = {}): Promise<JobRow[]> {
  return db.query<JobRow>(
    `select j.id, j.kind, j.user_id, u.full_name as user_name, j.feature_key, j.status, j.attempts, j.last_error, j.skip_reason,
            j.run_at, j.sent_at, j.created_at, j.telegram_message_id, c.full_name as created_by_name,
            left(j.payload->>'text', 200) as preview
       from notification_jobs j
       left join users u on u.id = j.user_id
       left join users c on c.id = j.created_by
      where ($1::text is null or j.status = $1) and ($2::text is null or j.kind like $2 || '%') and ($3::uuid is null or j.user_id = $3)
      order by j.created_at desc limit $4 offset $5`,
    [f.status ?? null, f.kind ?? null, f.userId ?? null, Math.min(f.limit ?? 50, 200), f.offset ?? 0],
  );
}

export async function jobCounts(db: Db): Promise<Record<string, number>> {
  const rows = await db.query<{ status: string; n: number }>(
    `select status, count(*)::int as n from notification_jobs where created_at > now() - interval '7 days' group by status`,
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

export async function retryJob(db: Db, id: string, actorId: string): Promise<void> {
  const rows = await db.query(
    `update notification_jobs set status = 'pending', run_at = now(), last_error = null, skip_reason = null,
            max_attempts = greatest(max_attempts, attempts + 1)
      where id = $1 and status in ('failed', 'skipped', 'cancelled') returning id`, [id],
  );
  if (!rows.length) throw new DomainError("فقط پیام‌های ناموفق، ردشده یا لغوشده قابل ارسال مجدد هستند.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "notification.retry", entityType: "notification", entityId: id });
}

export async function cancelJob(db: Db, id: string, actorId: string): Promise<void> {
  const rows = await db.query(`update notification_jobs set status = 'cancelled' where id = $1 and status = 'pending' returning id`, [id]);
  if (!rows.length) throw new DomainError("فقط پیام‌های در انتظار قابل توقف هستند.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "notification.cancel", entityType: "notification", entityId: id });
}

export async function retryAllFailed(db: Db, actorId: string): Promise<number> {
  const rows = await db.query(
    `update notification_jobs set status = 'pending', run_at = now(), last_error = null, max_attempts = attempts + 1
      where status = 'failed' and created_at > now() - interval '7 days' and coalesce(last_error, '') not like '%blocked%' returning id`,
  );
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "notification.retry_all", entityType: "notification", next: { count: rows.length } });
  return rows.length;
}

export type Audience =
  | { type: "all_members" }
  | { type: "all_admins" }
  | { type: "job_title"; id: string }
  | { type: "users"; ids: string[] };

/** Active, linked, non-blocked recipients for an audience. */
export async function resolveAudience(db: Db, a: Audience): Promise<{ id: string; full_name: string }[]> {
  const where =
    a.type === "all_members" ? "true"
    : a.type === "all_admins" ? "u.role = 'ADMIN'"
    : a.type === "job_title" ? "u.job_title_id = $1::uuid"
    : "u.id = any($1::uuid[])";
  const params = a.type === "job_title" ? [a.id] : a.type === "users" ? [`{${a.ids.join(",")}}`] : [];
  return db.query(
    `select u.id, u.full_name from users u
       join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null and not t.is_blocked
      where u.status = 'active' and u.deleted_at is null and ${where}
      order by u.full_name`, params,
  );
}

/** Manual or scheduled broadcast. One job per recipient; the worker sends at a safe rate. */
export async function broadcast(db: Db, a: Audience, text: string, actorId: string, runAt?: Date): Promise<number> {
  const clean = text.trim();
  if (clean.length < 1 || clean.length > 3500) throw new DomainError("متن پیام باید بین ۱ تا ۳۵۰۰ کاراکتر باشد.");
  const recipients = await resolveAudience(db, a);
  if (!recipients.length) throw new DomainError("گیرنده فعال و متصل به ربات پیدا نشد.");
  const batch = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const escaped = clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  for (const r of recipients) {
    await enqueue(db, { kind: "broadcast", userId: r.id, dedupeKey: `broadcast:${batch}:${r.id}`, payload: { text: `📢 ${escaped}` }, createdBy: actorId, runAt });
  }
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "notification.broadcast", entityType: "notification", entityId: batch, next: { audience: a, recipients: recipients.length, text: clean.slice(0, 500) } });
  return recipients.length;
}

export async function isAutomationPaused(db: Db): Promise<boolean> {
  const [r] = await db.query<{ value: unknown }>(`select value from system_settings where key = 'automation_paused'`);
  return r?.value === true;
}

export async function setAutomationPaused(db: Db, paused: boolean, actorId: string): Promise<void> {
  await db.query(
    `insert into system_settings (key, value, updated_by) values ('automation_paused', $1::jsonb, $2)
     on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by`, [JSON.stringify(paused), actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: paused ? "automation.pause" : "automation.resume", entityType: "setting", entityId: "automation_paused" });
}
