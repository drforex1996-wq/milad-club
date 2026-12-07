import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

export interface Criterion { id: string; key: string; name: string; weight: number; is_active: boolean; sort_order: number }

export async function listCriteria(db: Db, activeOnly = false): Promise<Criterion[]> {
  return db.query<Criterion>(`select id, key, name, weight::float8 as weight, is_active, sort_order from scoring_criteria where ($1 = false or is_active) order by sort_order, name`, [activeOnly]);
}

export async function saveCriterion(db: Db, id: string | null, c: { key: string; name: string; weight: number; isActive: boolean; sortOrder: number }, actorId: string): Promise<void> {
  if (!/^[a-z0-9_]{2,32}$/.test(c.key)) throw new DomainError("کلید معیار فقط حروف کوچک انگلیسی، عدد و _ است.");
  if (c.name.trim().length < 2) throw new DomainError("نام معیار را وارد کنید.");
  if (!(c.weight > 0 && c.weight <= 100)) throw new DomainError("وزن باید بین ۰ و ۱۰۰ باشد.");
  if (id) await db.query(`update scoring_criteria set key = $2, name = $3, weight = $4, is_active = $5, sort_order = $6 where id = $1`, [id, c.key, c.name.trim(), c.weight, c.isActive, c.sortOrder]);
  else await db.query(`insert into scoring_criteria (key, name, weight, is_active, sort_order) values ($1, $2, $3, $4, $5)`, [c.key, c.name.trim(), c.weight, c.isActive, c.sortOrder]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "scoring.criterion", entityType: "scoring_criterion", entityId: id ?? c.key, next: c });
}

/** Weighted average of criteria scores; missing criteria are ignored, not counted as zero. */
export function weightedScore(scores: Record<string, number>, criteria: Pick<Criterion, "key" | "weight">[]): number | null {
  let sum = 0, weights = 0;
  for (const c of criteria) {
    const s = scores[c.key];
    if (typeof s !== "number" || !Number.isFinite(s)) continue;
    sum += s * c.weight;
    weights += c.weight;
  }
  return weights ? Math.round((sum / weights) * 100) / 100 : null;
}

export async function scoreContent(
  db: Db, contentId: string, versionId: string | null, evaluatorId: string,
  input: { overall?: number; criteria?: Record<string, number> }, comment: string | null,
): Promise<number> {
  const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for('quality_scoring', $1) as on`, [evaluatorId]);
  if (!on) throw new DomainError("ماژول امتیاز کیفیت فعال نیست.");
  const [ev] = await db.query<{ role: string }>(`select role from users where id = $1 and status = 'active'`, [evaluatorId]);
  if (ev?.role !== "ADMIN") throw new DomainError("فقط ادمین می‌تواند امتیاز دهد.");
  const [c] = await db.query(`select 1 from content_items where id = $1 and deleted_at is null`, [contentId]);
  if (!c) throw new DomainError("محتوا پیدا نشد.");
  if (versionId) {
    const [v] = await db.query(`select 1 from content_versions where id = $1 and content_id = $2`, [versionId, contentId]);
    if (!v) throw new DomainError("نسخه متعلق به این محتوا نیست.");
  }
  let mode: "overall" | "criteria";
  let score: number | null;
  let crit: Record<string, number> = {};
  if (input.criteria && Object.keys(input.criteria).length) {
    const criteria = await listCriteria(db, true);
    for (const [k, v] of Object.entries(input.criteria)) {
      if (!criteria.some((x) => x.key === k)) throw new DomainError(`معیار «${k}» تعریف نشده است.`);
      if (!(v >= 1 && v <= 10)) throw new DomainError("هر امتیاز باید بین ۱ تا ۱۰ باشد.");
      crit[k] = v;
    }
    mode = "criteria";
    score = weightedScore(crit, criteria);
  } else {
    mode = "overall";
    score = input.overall ?? null;
    crit = {};
  }
  if (score === null || !(score >= 1 && score <= 10)) throw new DomainError("امتیاز باید بین ۱ تا ۱۰ باشد.");
  const [prev] = await db.query<{ score: number }>(
    `select score::float8 as score from quality_scores where content_id = $1 and coalesce(version_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid) and evaluator_id = $3`,
    [contentId, versionId, evaluatorId]);
  await db.query(
    `insert into quality_scores (content_id, version_id, evaluator_id, mode, score, criteria, comment) values ($1, $2, $3, $4, $5, $6::jsonb, $7)
     on conflict (content_id, coalesce(version_id, '00000000-0000-0000-0000-000000000000'::uuid), evaluator_id)
     do update set mode = excluded.mode, score = excluded.score, criteria = excluded.criteria, comment = excluded.comment`,
    [contentId, versionId, evaluatorId, mode, score, JSON.stringify(crit), comment?.slice(0, 1000) ?? null]);
  await writeAudit(db, { actorUserId: evaluatorId, actorType: "admin", action: prev ? "score.change" : "score.create", entityType: "content", entityId: contentId,
    previous: prev ? { score: prev.score } : undefined, next: { score, mode, criteria: crit, version_id: versionId }, reason: comment });
  return score;
}

export async function scoresOf(db: Db, contentId: string) {
  return db.query<{ id: string; version_no: number | null; evaluator: string; mode: string; score: number; criteria: Record<string, number>; comment: string | null; created_at: string | Date }>(
    `select s.id, v.version_no, u.full_name as evaluator, s.mode, s.score::float8 as score, s.criteria, s.comment, s.created_at
       from quality_scores s join users u on u.id = s.evaluator_id left join content_versions v on v.id = s.version_id
      where s.content_id = $1 order by s.created_at desc`, [contentId]);
}

// --------------------------------------------------------- contributors
/** Explicit shares if set; otherwise equal shares for producer, designer and editor. */
export async function contributorsOf(db: Db, contentId: string): Promise<{ user_id: string; name: string; role: string; share_percent: number; explicit: boolean }[]> {
  const explicit = await db.query<{ user_id: string; name: string; role: string; share_percent: number }>(
    `select c.user_id, u.full_name as name, c.role, c.share_percent::float8 as share_percent from content_contributors c join users u on u.id = c.user_id where c.content_id = $1 order by c.share_percent desc`, [contentId]);
  if (explicit.length) return explicit.map((e) => ({ ...e, explicit: true }));
  const derived = await db.query<{ user_id: string; name: string; role: string }>(
    `select x.user_id, u.full_name as name, x.role from content_items c
       cross join lateral (values (c.producer_id, 'producer'), (c.designer_id, 'designer'), (c.editor_id, 'editor')) as x(user_id, role)
       join users u on u.id = x.user_id where c.id = $1 and x.user_id is not null`, [contentId]);
  const people = [...new Map(derived.map((d) => [d.user_id, d])).values()];
  return people.map((p) => ({ ...p, share_percent: Math.round((100 / people.length) * 100) / 100, explicit: false }));
}

export async function setContributors(db: Db, contentId: string, rows: { userId: string; role: string; share: number }[], actorId: string): Promise<void> {
  const total = rows.reduce((s, r) => s + r.share, 0);
  if (rows.length && Math.abs(total - 100) > 0.5) throw new DomainError("مجموع سهم‌ها باید ۱۰۰ درصد باشد.");
  await db.tx(async (tx) => {
    await tx.query(`delete from content_contributors where content_id = $1`, [contentId]);
    for (const r of rows) await tx.query(`insert into content_contributors (content_id, user_id, role, share_percent) values ($1, $2, $3, $4)`, [contentId, r.userId, r.role, r.share]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "content.contributors", entityType: "content", entityId: contentId, next: rows });
  });
}

/** Average of valid scores per member, weighted by their share. Unscored content is excluded (never zero). */
export async function memberQuality(db: Db, from: string, to: string): Promise<{ user_id: string; avg_score: number; scored_items: number }[]> {
  return db.query(
    `with scored as (
       select s.content_id, avg(s.score)::float8 as score from quality_scores s join content_items c on c.id = s.content_id
        where c.deleted_at is null and c.publish_date between $1::date and $2::date group by s.content_id),
     shares as (
       select c.id as content_id, x.user_id, 1.0 / count(*) over (partition by c.id) as share
         from content_items c cross join lateral (select distinct unnest(array[c.producer_id, c.designer_id, c.editor_id]) as user_id) x
        where x.user_id is not null and not exists (select 1 from content_contributors cc where cc.content_id = c.id)
       union all
       select content_id, user_id, sum(share_percent)::float8 / 100 from content_contributors group by content_id, user_id)
     select sh.user_id, round((sum(sc.score * sh.share) / sum(sh.share))::numeric, 2)::float8 as avg_score, count(*)::int as scored_items
       from scored sc join shares sh on sh.content_id = sc.content_id group by sh.user_id`, [from, to]);
}
