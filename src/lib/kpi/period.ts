/**
 * KPI engine (spec section 23). Every rate states its numerator and
 * denominator; a zero denominator gives null ("—"), never 0 %. Missing
 * data is not counted as zero. Periods are Tehran calendar dates.
 */
import type { Db } from "../db-types";

export function pct(n: number, d: number): number | null {
  return d > 0 ? Math.round((n / d) * 1000) / 10 : null;
}

export interface PlatformKpi {
  platform_id: string; platform: string; planned: number; published: number; published_late: number;
  not_published: number; rescheduled: number; not_planned: number; unreported: number; off_calendar: number;
}

export interface MemberKpi {
  user_id: string; name: string; job_title: string | null;
  tasks_assigned: number; tasks_completed: number; tasks_due: number; tasks_on_time: number; on_time_rate: number | null;
  content_produced: number; content_approved: number; corrections: number; avg_quality: number | null; scored_items: number;
  reports_expected: number; reports_submitted: number; reporting_rate: number | null;
  warmups: number; warmups_ack: number; participation_rate: number | null;
  blockers: number; attributable_delays: number; external_delays: number;
}

export interface PeriodKpis {
  from: string; to: string; generated_at: string;
  team: { active_members: number };
  tasks: { planned: number; completed: number; due: number; on_time: number; overdue_open: number; cancelled: number; on_time_rate: number | null };
  content: {
    planned_unique: number; produced: number; ready: number; published_unique: number; not_published_unique: number;
    planned_slots: number; eligible_slots: number; published_slots: number; late_slots: number; unreported_slots: number;
    calendar_achievement: number | null; self_reported: number; verified: number; off_calendar: number;
  };
  platforms: PlatformKpi[];
  reporting: { expected: number; submitted: number; compliance: number | null };
  quality: { avg: number | null; scored_items: number };
  management: { decided: number; approved: number; changes_requested: number; rejected: number; pending: number; avg_decision_minutes: number | null; approval_delayed_publications: number };
  blockers: { opened: number; resolved: number; open_now: number; categories: { category: string; n: number }[] };
  delays: { attributable: number; external: number; reasons: { reason: string; n: number }[] };
  decisions_needed: { time_requests: number; open_blockers: number; pending_approvals: number };
  members: MemberKpi[];
}

export async function computePeriod(db: Db, from: string, to: string, now = new Date()): Promise<PeriodKpis> {
  const nowIso = now.toISOString();
  const p = [from, to, nowIso];

  const [team] = await db.query<{ active_members: number }>(
    `select count(*)::int as active_members from users where status = 'active' and deleted_at is null`);

  // Tasks whose deadline falls in the period (Tehran date). "Due" = deadline passed or completed.
  const [tasks] = await db.query<PeriodKpis["tasks"]>(
    `with t as (
       select * from tasks where deleted_at is null and recurrence is null and deadline is not null
         and (deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date)
     select count(*) filter (where status <> 'cancelled')::int as planned,
            count(*) filter (where status = 'completed')::int as completed,
            count(*) filter (where status <> 'cancelled' and (deadline < $3::timestamptz or status = 'completed'))::int as due,
            count(*) filter (where status = 'completed' and completed_at <= deadline)::int as on_time,
            count(*) filter (where status not in ('completed', 'cancelled') and deadline < $3::timestamptz)::int as overdue_open,
            count(*) filter (where status = 'cancelled')::int as cancelled,
            null::float8 as on_time_rate
       from t`, p);
  tasks.on_time_rate = pct(tasks.on_time, tasks.due);

  const [content] = await db.query<PeriodKpis["content"]>(
    `with c as (select * from content_items where deleted_at is null and status <> 'cancelled' and publish_date between $1::date and $2::date),
          s as (select c.id, pr.status, pr.verified from c join content_platforms x on x.content_id = c.id
                  left join publication_records pr on pr.content_id = c.id and pr.platform_id = x.platform_id),
          pub_stage as (select sort_order from workflow_stages where is_publication limit 1)
     select (select count(*)::int from c) as planned_unique,
            (select count(*)::int from c join workflow_stages ws on ws.key = c.stage where ws.sort_order >= (select sort_order from pub_stage) or c.status = 'done') as produced,
            (select count(*)::int from c join workflow_stages ws on ws.key = c.stage where ws.sort_order >= (select sort_order from pub_stage) and c.status = 'active'
               and not exists (select 1 from s where s.id = c.id and s.status in ('published', 'published_late'))) as ready,
            (select count(distinct id)::int from s where status in ('published', 'published_late')) as published_unique,
            (select count(*)::int from c where exists (select 1 from s where s.id = c.id and s.status = 'not_published')
               and not exists (select 1 from s where s.id = c.id and s.status in ('published', 'published_late'))) as not_published_unique,
            (select count(*)::int from s) as planned_slots,
            (select count(*)::int from s where status in ('published', 'published_late', 'not_published')) as eligible_slots,
            (select count(*)::int from s where status in ('published', 'published_late')) as published_slots,
            (select count(*)::int from s where status = 'published_late') as late_slots,
            (select count(*)::int from s where status is null) as unreported_slots,
            null::float8 as calendar_achievement,
            (select count(*)::int from s where status is not null and not verified) as self_reported,
            (select count(*)::int from s where verified) as verified,
            (select count(*)::int from publication_records where content_id is null and planned_date between $1::date and $2::date) as off_calendar`, [from, to]);
  // Achievement: done / (done + not published). Unreported is neither, so it is excluded and shown separately.
  content.calendar_achievement = pct(content.published_slots, content.eligible_slots);

  const platforms = await db.query<PlatformKpi>(
    `select p.id as platform_id, p.name as platform,
            count(x.content_id)::int as planned,
            count(*) filter (where pr.status = 'published')::int as published,
            count(*) filter (where pr.status = 'published_late')::int as published_late,
            count(*) filter (where pr.status = 'not_published')::int as not_published,
            count(*) filter (where pr.status = 'rescheduled')::int as rescheduled,
            count(*) filter (where pr.status = 'not_planned')::int as not_planned,
            count(*) filter (where x.content_id is not null and pr.status is null)::int as unreported,
            (select count(*)::int from publication_records o where o.content_id is null and o.platform_id = p.id and o.planned_date between $1::date and $2::date) as off_calendar
       from platforms p
       left join (content_platforms x join content_items c on c.id = x.content_id and c.deleted_at is null and c.status <> 'cancelled'
                  and c.publish_date between $1::date and $2::date) on x.platform_id = p.id
       left join publication_records pr on pr.content_id = x.content_id and pr.platform_id = p.id
      where p.deleted_at is null and (p.is_active or x.content_id is not null)
      group by p.id, p.name, p.sort_order order by p.sort_order`, [from, to]);

  const [reporting] = await db.query<PeriodKpis["reporting"]>(
    `select count(*)::int as expected, count(*) filter (where d.status = 'submitted')::int as submitted, null::float8 as compliance
       from daily_reports d join report_templates t on t.id = d.template_id
      where t.kind = 'checkout' and d.report_date between $1::date and $2::date`, [from, to]);
  reporting.compliance = pct(reporting.submitted, reporting.expected);

  const [quality] = await db.query<PeriodKpis["quality"]>(
    `select round(avg(s.score)::numeric, 2)::float8 as avg, count(distinct s.content_id)::int as scored_items
       from quality_scores s join content_items c on c.id = s.content_id
      where c.deleted_at is null and c.publish_date between $1::date and $2::date`, [from, to]);

  const [management] = await db.query<PeriodKpis["management"]>(
    `select count(*) filter (where r.status = 'closed')::int as decided,
            count(*) filter (where v.status = 'approved')::int as approved,
            count(*) filter (where v.status = 'changes_requested')::int as changes_requested,
            count(*) filter (where v.status = 'rejected')::int as rejected,
            (select count(*)::int from approval_requests where status = 'open') as pending,
            round((avg(extract(epoch from (r.decided_at - r.requested_at)) / 60) filter (where r.status = 'closed'))::numeric, 1)::float8 as avg_decision_minutes,
            (select count(*)::int from publication_records where reason = 'no_approval' and planned_date between $1::date and $2::date) as approval_delayed_publications
       from approval_requests r join content_versions v on v.id = r.version_id
      where (r.requested_at at time zone 'Asia/Tehran')::date between $1::date and $2::date`, [from, to]);

  const [blk] = await db.query<{ opened: number; resolved: number; open_now: number }>(
    `select count(*) filter (where (created_at at time zone 'Asia/Tehran')::date between $1::date and $2::date)::int as opened,
            count(*) filter (where (resolved_at at time zone 'Asia/Tehran')::date between $1::date and $2::date)::int as resolved,
            (select count(*)::int from blockers where status = 'open') as open_now
       from blockers`, [from, to]);
  const categories = await db.query<{ category: string; n: number }>(
    `select category, count(*)::int as n from blockers where (created_at at time zone 'Asia/Tehran')::date between $1::date and $2::date group by category order by n desc`, [from, to]);

  // Delays: a late or overdue task is "external" when it had an approval/dependency blocker; otherwise attributable.
  const [delays] = await db.query<{ attributable: number; external: number }>(
    `with late as (
       select t.id, t.assignee_id,
              exists (select 1 from blockers b where b.task_id = t.id and b.category in ('approval', 'dependency', 'technical', 'resources')) as external
         from tasks t
        where t.deleted_at is null and t.recurrence is null and t.status <> 'cancelled' and t.deadline is not null
          and (t.deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date
          and ((t.status = 'completed' and t.completed_at > t.deadline) or (t.status <> 'completed' and t.deadline < $3::timestamptz)))
     select count(*) filter (where not external)::int as attributable, count(*) filter (where external)::int as external from late`, p);
  delays.external += management.approval_delayed_publications;
  const reasons = await db.query<{ reason: string; n: number }>(
    `select coalesce(r.value->>'choice', r.value #>> '{}') as reason, count(*)::int as n
       from report_responses r join report_questions q on q.id = r.question_id and q.key = 'reason'
       join daily_reports d on d.id = r.report_id join report_templates t on t.id = d.template_id and t.kind = 'checkout'
      where d.report_date between $1::date and $2::date group by 1 order by n desc`, [from, to]);

  const [decisions] = await db.query<PeriodKpis["decisions_needed"]>(
    `select (select count(*)::int from time_change_requests where status = 'pending') as time_requests,
            (select count(*)::int from blockers where status = 'open') as open_blockers,
            (select count(*)::int from approval_requests where status = 'open') as pending_approvals`);

  const members = await memberKpis(db, from, to, now);

  return {
    from, to, generated_at: nowIso, team, tasks, content, platforms, reporting, quality, management,
    blockers: { ...blk, categories }, delays: { ...delays, reasons }, decisions_needed: decisions, members,
  };
}

export async function memberKpis(db: Db, from: string, to: string, now = new Date(), userId?: string): Promise<MemberKpi[]> {
  const rows = await db.query<MemberKpi>(
    `with m as (
       select u.id, u.full_name, j.title as job_title from users u left join job_titles j on j.id = u.job_title_id
        where u.deleted_at is null and (u.status = 'active' or exists (select 1 from tasks t where t.assignee_id = u.id
              and (t.deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date))
          and ($4::uuid is null or u.id = $4)),
     t as (
       select assignee_id as user_id,
              count(*) filter (where status <> 'cancelled')::int as assigned,
              count(*) filter (where status = 'completed')::int as completed,
              count(*) filter (where status <> 'cancelled' and (deadline < $3::timestamptz or status = 'completed'))::int as due,
              count(*) filter (where status = 'completed' and completed_at <= deadline)::int as on_time
         from tasks where deleted_at is null and recurrence is null and deadline is not null
          and (deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date group by assignee_id),
     c as (
       select x.user_id, count(distinct ci.id)::int as produced,
              count(distinct ci.id) filter (where ci.approval_status = 'approved')::int as approved
         from content_items ci cross join lateral (select distinct unnest(array[ci.producer_id, ci.designer_id, ci.editor_id]) as user_id) x
         join workflow_stages ws on ws.key = ci.stage
        where ci.deleted_at is null and ci.status <> 'cancelled' and ci.publish_date between $1::date and $2::date and x.user_id is not null
          and (ws.sort_order >= (select sort_order from workflow_stages where is_publication limit 1) or ci.status = 'done')
        group by x.user_id),
     corr as (
       select v.submitted_by as user_id, count(*)::int as n from content_versions v
        where v.status = 'changes_requested' and (v.created_at at time zone 'Asia/Tehran')::date between $1::date and $2::date group by v.submitted_by),
     rep as (
       select d.user_id, count(*)::int as expected, count(*) filter (where d.status = 'submitted')::int as submitted
         from daily_reports d join report_templates rt on rt.id = d.template_id and rt.kind = 'checkout'
        where d.report_date between $1::date and $2::date group by d.user_id),
     w as (
       select user_id, count(*)::int as n, count(*) filter (where acknowledged_at is not null)::int as ack
         from warmup_deliveries where warmup_date between $1::date and $2::date group by user_id),
     b as (
       select user_id, count(*)::int as n from blockers where (created_at at time zone 'Asia/Tehran')::date between $1::date and $2::date group by user_id),
     late as (
       select t.assignee_id as user_id,
              count(*) filter (where not exists (select 1 from blockers bl where bl.task_id = t.id and bl.category in ('approval', 'dependency', 'technical', 'resources')))::int as attributable,
              count(*) filter (where exists (select 1 from blockers bl where bl.task_id = t.id and bl.category in ('approval', 'dependency', 'technical', 'resources')))::int as external
         from tasks t where t.deleted_at is null and t.recurrence is null and t.status <> 'cancelled' and t.deadline is not null
          and (t.deadline at time zone 'Asia/Tehran')::date between $1::date and $2::date
          and ((t.status = 'completed' and t.completed_at > t.deadline) or (t.status <> 'completed' and t.deadline < $3::timestamptz))
        group by t.assignee_id)
     select m.id as user_id, m.full_name as name, m.job_title,
            coalesce(t.assigned, 0) as tasks_assigned, coalesce(t.completed, 0) as tasks_completed,
            coalesce(t.due, 0) as tasks_due, coalesce(t.on_time, 0) as tasks_on_time, null::float8 as on_time_rate,
            coalesce(c.produced, 0) as content_produced, coalesce(c.approved, 0) as content_approved, coalesce(corr.n, 0) as corrections,
            null::float8 as avg_quality, 0 as scored_items,
            coalesce(rep.expected, 0) as reports_expected, coalesce(rep.submitted, 0) as reports_submitted, null::float8 as reporting_rate,
            coalesce(w.n, 0) as warmups, coalesce(w.ack, 0) as warmups_ack, null::float8 as participation_rate,
            coalesce(b.n, 0) as blockers, coalesce(late.attributable, 0) as attributable_delays, coalesce(late.external, 0) as external_delays
       from m left join t on t.user_id = m.id left join c on c.user_id = m.id left join corr on corr.user_id = m.id
       left join rep on rep.user_id = m.id left join w on w.user_id = m.id left join b on b.user_id = m.id left join late on late.user_id = m.id
      order by m.full_name`, [from, to, now.toISOString(), userId ?? null]);
  const q = await db.query<{ user_id: string; avg_score: number; scored_items: number }>(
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
  const qm = new Map(q.map((x) => [x.user_id, x]));
  for (const r of rows) {
    r.on_time_rate = pct(r.tasks_on_time, r.tasks_due);
    r.reporting_rate = pct(r.reports_submitted, r.reports_expected);
    r.participation_rate = pct(r.warmups_ack, r.warmups);
    r.avg_quality = qm.get(r.user_id)?.avg_score ?? null;
    r.scored_items = qm.get(r.user_id)?.scored_items ?? 0;
  }
  return rows;
}

/** Optional composite score; null when there is not enough data for any weighted part. */
export function compositeScore(m: Pick<MemberKpi, "on_time_rate" | "reporting_rate" | "avg_quality">, calendar: number | null, weights: Record<string, number>): number | null {
  const parts: [number | null, number][] = [
    [m.on_time_rate, weights.on_time ?? 0],
    [m.reporting_rate, weights.reporting ?? 0],
    [m.avg_quality === null ? null : m.avg_quality * 10, weights.quality ?? 0],
    [calendar, weights.calendar ?? 0],
  ];
  let sum = 0, w = 0;
  for (const [v, weight] of parts) {
    if (v === null || weight <= 0) continue;
    sum += v * weight;
    w += weight;
  }
  return w ? Math.round((sum / w) * 10) / 10 : null;
}

export function delta(cur: number | null, prev: number | null): number | null {
  return cur === null || prev === null ? null : Math.round((cur - prev) * 10) / 10;
}
