import { importKey, mapRows, parseCsv, type ImportIssue, type ImportRow } from "../calendar/csv";
import type { ContentInput } from "../calendar/validation";
import type { Db } from "../db-types";
import { writeAudit } from "./audit";
import { createContent } from "./content";

export interface ImportPreviewRow {
  line: number;
  title: string;
  date: string;
  status: "new" | "duplicate" | "error";
  message?: string;
  input?: ContentInput;
  key: string;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  issues: ImportIssue[];
  counts: { new: number; duplicate: number; error: number };
}

const norm = (s: string) => s.trim().toLowerCase().replace(/^@/, "").replace(/\s+/g, " ");

/** Validates a CSV against the database without writing anything. */
export async function previewImport(db: Db, csv: string): Promise<ImportPreview> {
  const { rows, issues } = mapRows(parseCsv(csv));
  const types = await db.query<{ id: string; key: string; name: string }>(`select id, key, name from content_types where deleted_at is null`);
  const platforms = await db.query<{ id: string; key: string; name: string }>(`select id, key, name from platforms where deleted_at is null`);
  const people = await db.query<{ id: string; full_name: string; email: string | null; username: string | null }>(
    `select u.id, u.full_name, u.email::text as email, t.username from users u
       left join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null where u.deleted_at is null`);
  const existing = new Set((await db.query<{ k: string }>(
    `select publish_date::text || '|' || lower(regexp_replace(btrim(title), '\\s+', ' ', 'g')) as k from content_items where deleted_at is null`)).map((r) => r.k));

  const findType = (v: string) => types.find((t) => norm(t.key) === norm(v) || norm(t.name) === norm(v));
  const findPlatform = (v: string) => platforms.find((p) => norm(p.key) === norm(v) || norm(p.name) === norm(v));
  const findPerson = (v: string) => people.filter((p) => norm(p.full_name) === norm(v) || (p.email && norm(p.email) === norm(v)) || (p.username && norm(p.username) === norm(v)));

  const seen = new Set<string>();
  const out: ImportPreviewRow[] = [];
  for (const r of rows) {
    const key = importKey(r);
    const base = { line: r.line, title: r.title, date: r.publishDate, key };
    const errors: string[] = [];
    const type = r.contentType ? findType(r.contentType) : undefined;
    if (r.contentType && !type) errors.push(`نوع «${r.contentType}» تعریف نشده است`);
    const platformIds: string[] = [];
    for (const p of r.platforms) {
      const found = findPlatform(p);
      if (found) platformIds.push(found.id); else errors.push(`پلتفرم «${p}» تعریف نشده است`);
    }
    const person = (field: keyof ImportRow, label: string) => {
      const v = r[field] as string | null;
      if (!v) return null;
      const found = findPerson(v);
      if (found.length === 1) return found[0].id;
      errors.push(found.length ? `${label} «${v}» با چند نفر مطابقت دارد` : `${label} «${v}» پیدا نشد`);
      return null;
    };
    const input: ContentInput = {
      title: r.title, topic: r.topic, contentTypeId: type?.id ?? null, campaignId: null, audience: r.audience,
      publishDate: r.publishDate, publishTime: r.publishTime, scenario: r.scenario, caption: r.caption, cta: r.cta,
      producerId: person("producer", "مسئول تولید"), designerId: person("designer", "مسئول طراحی"), editorId: person("editor", "مسئول تدوین"),
      publisherId: person("publisher", "مسئول انتشار"), approverId: null, deadline: null, priority: r.priority,
      platformIds: [...new Set(platformIds)], notes: r.notes,
    };
    if (errors.length) out.push({ ...base, status: "error", message: errors.join("؛ ") });
    else if (existing.has(key) || seen.has(key)) out.push({ ...base, status: "duplicate", message: seen.has(key) ? "تکراری در همین فایل" : "قبلاً در تقویم ثبت شده" });
    else out.push({ ...base, status: "new", input });
    seen.add(key);
  }
  return {
    rows: out, issues,
    counts: { new: out.filter((r) => r.status === "new").length, duplicate: out.filter((r) => r.status === "duplicate").length, error: out.filter((r) => r.status === "error").length + issues.length },
  };
}

/** Imports only the valid, non-duplicate rows. */
export async function commitImport(db: Db, csv: string, actorId: string): Promise<{ created: number; preview: ImportPreview }> {
  const preview = await previewImport(db, csv);
  let created = 0;
  for (const row of preview.rows) {
    if (row.status !== "new" || !row.input) continue;
    await createContent(db, row.input, actorId, row.key);
    created++;
  }
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "content.import", entityType: "content", next: { created, ...preview.counts } });
  return { created, preview };
}
