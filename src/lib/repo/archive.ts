/**
 * Smart content archive (spec 28): search across content records —
 * titles, scenarios, captions, campaigns, platforms, Telegram media ids,
 * versions, approvals, scores, feedback and publication links.
 *
 * Media files are not stored on the server. Telegram file ids are
 * references only, not a guaranteed permanent backup of the files.
 */
import type { Db } from "../db-types";

export interface ArchiveFilters {
  q?: string;
  from?: string;
  to?: string;
  typeId?: string;
  userId?: string;
  campaignId?: string;
  platformId?: string;
  limit?: number;
}

export interface ArchiveRow {
  id: string;
  title: string;
  publish_date: string;
  content_type: string | null;
  campaign: string | null;
  stage: string;
  status: string;
  platforms: string | null;
  people: string | null;
  snippet: string | null;
  versions: number;
  approvals: number;
  last_decision: string | null;
  avg_score: number | null;
  feedback: number;
  media_refs: number;
  post_urls: string[];
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;

export async function searchArchive(db: Db, f: ArchiveFilters): Promise<ArchiveRow[]> {
  const where = [`c.deleted_at is null`];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const q = f.q?.trim();
  if (q) {
    const x = p(like(q));
    // Searches the text fields of the item, its versions' notes, approval comments and publication links.
    where.push(`(c.title ilike ${x} or c.topic ilike ${x} or c.scenario ilike ${x} or c.caption ilike ${x} or c.cta ilike ${x} or c.notes ilike ${x}
      or exists (select 1 from content_versions v where v.content_id = c.id and v.note ilike ${x})
      or exists (select 1 from approvals a join content_versions av on av.id = a.version_id where av.content_id = c.id and a.comment ilike ${x})
      or exists (select 1 from publication_records pr where pr.content_id = c.id and pr.post_url ilike ${x})
      or exists (select 1 from media_references mr where mr.content_id = c.id and (mr.caption ilike ${x} or mr.file_name ilike ${x})))`);
  }
  if (f.from) where.push(`c.publish_date >= ${p(f.from)}::date`);
  if (f.to) where.push(`c.publish_date <= ${p(f.to)}::date`);
  if (f.typeId) where.push(`c.content_type_id = ${p(f.typeId)}`);
  if (f.campaignId) where.push(`c.campaign_id = ${p(f.campaignId)}`);
  if (f.platformId) where.push(`exists (select 1 from content_platforms cp where cp.content_id = c.id and cp.platform_id = ${p(f.platformId)})`);
  if (f.userId) {
    const u = p(f.userId);
    where.push(`(${u} in (c.producer_id, c.designer_id, c.editor_id, c.publisher_id, c.approver_id)
      or exists (select 1 from content_contributors cc where cc.content_id = c.id and cc.user_id = ${u}))`);
  }
  const limit = p(Math.min(Math.max(f.limit ?? 100, 1), 300));
  const snippetParam = q ? p(q) : null;
  return db.query<ArchiveRow>(
    `select c.id, c.title, c.publish_date::text as publish_date, ct.name as content_type, cp2.name as campaign, ws.name as stage, c.status,
            (select string_agg(pl.name, '، ' order by pl.sort_order) from content_platforms x join platforms pl on pl.id = x.platform_id where x.content_id = c.id) as platforms,
            (select string_agg(distinct u.full_name, '، ') from users u where u.id in (c.producer_id, c.designer_id, c.editor_id, c.publisher_id)) as people,
            ${snippetParam
              ? `(select substr(t, greatest(1, strpos(lower(t), lower(${snippetParam})) - 40), 160) from (select coalesce(nullif(c.caption, ''), nullif(c.scenario, ''), c.topic) as t) s where t is not null)`
              : `left(coalesce(nullif(c.caption, ''), nullif(c.scenario, ''), c.topic), 160)`} as snippet,
            (select count(*)::int from content_versions v where v.content_id = c.id) as versions,
            (select count(*)::int from approvals a join content_versions av on av.id = a.version_id where av.content_id = c.id) as approvals,
            (select a.decision from approvals a join content_versions av on av.id = a.version_id where av.content_id = c.id order by a.created_at desc limit 1) as last_decision,
            (select round(avg(s.score)::numeric, 1)::float8 from quality_scores s where s.content_id = c.id) as avg_score,
            (select count(*)::int from approvals a join content_versions av on av.id = a.version_id where av.content_id = c.id and a.comment is not null and a.comment <> '') as feedback,
            ((select count(*)::int from media_references mr where mr.content_id = c.id) + (case when c.telegram_file_id is not null then 1 else 0 end)) as media_refs,
            coalesce((select array_agg(pr.post_url) from publication_records pr where pr.content_id = c.id and pr.post_url is not null), '{}') as post_urls
       from content_items c
       join workflow_stages ws on ws.key = c.stage
       left join content_types ct on ct.id = c.content_type_id
       left join campaigns cp2 on cp2.id = c.campaign_id
      where ${where.join(" and ")}
      order by c.publish_date desc, c.created_at desc
      limit ${limit}`, params);
}
