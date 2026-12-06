/**
 * Campaign management (spec 26): definition, members, platforms, KPI
 * targets, and an independent content + execution performance report
 * computed from the campaign's own calendar items and tasks.
 */
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { pct } from "../kpi/period";
import { isUuid } from "../members/validation";
import { toLatinDigits } from "../time";
import { uuidArray } from "./sql-values";
import { diff, writeAudit } from "./audit";

export type CampaignStatus = "planned" | "active" | "paused" | "completed" | "cancelled";
export const CAMPAIGN_STATUSES: { value: CampaignStatus; label: string }[] = [
  { value: "planned", label: "برنامه‌ریزی‌شده" },
  { value: "active", label: "در حال اجرا" },
  { value: "paused", label: "متوقف" },
  { value: "completed", label: "پایان‌یافته" },
  { value: "cancelled", label: "لغوشده" },
];
export const campaignStatusLabel = (s: string) => CAMPAIGN_STATUSES.find((x) => x.value === s)?.label ?? s;

/** A KPI target. `actual` is entered by an admin (reach, sales… are not measured by the system). */
export interface CampaignKpi { label: string; target: string; actual: string | null }

export interface CampaignInput {
  name: string;
  goal: string | null;
  startDate: string | null;
  endDate: string | null;
  budget: number | null;
  managerId: string | null;
  status: CampaignStatus;
  memberIds: string[];
  platformIds: string[];
  kpi: CampaignKpi[];
  notes: string | null;
}

type RawForm = Record<string, string | string[] | undefined>;
const one = (f: RawForm, k: string) => { const v = f[k]; return toLatinDigits((Array.isArray(v) ? v[0] ?? "" : v ?? "")).trim(); };
const many = (f: RawForm, k: string) => { const v = f[k]; return v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => x.trim()).filter(Boolean); };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** KPI lines: «عنوان | هدف | مقدار واقعی» (the last part is optional). */
export function parseKpiLines(text: string): CampaignKpi[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 20).map((l) => {
    const [label, target = "", actual = ""] = l.split("|").map((x) => x.trim());
    return { label: label.slice(0, 120), target: target.slice(0, 60), actual: actual ? actual.slice(0, 60) : null };
  }).filter((k) => k.label.length > 0);
}

export function kpiLines(kpi: CampaignKpi[]): string {
  return kpi.map((k) => [k.label, k.target, k.actual ?? ""].join(" | ").replace(/\s*\|\s*$/, "")).join("\n");
}

export function parseCampaignInput(f: RawForm): { ok: true; value: CampaignInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = one(f, "name");
  if (name.length < 2 || name.length > 120) errors.name = "نام کمپین باید بین ۲ تا ۱۲۰ نویسه باشد.";
  const startDate = one(f, "start_date") || null;
  const endDate = one(f, "end_date") || null;
  if (startDate && !DATE.test(startDate)) errors.start_date = "تاریخ نامعتبر است.";
  if (endDate && !DATE.test(endDate)) errors.end_date = "تاریخ نامعتبر است.";
  if (startDate && endDate && !errors.start_date && !errors.end_date && endDate < startDate) errors.end_date = "تاریخ پایان قبل از شروع است.";
  const budgetRaw = one(f, "budget").replace(/[,،٬\s]/g, "");
  let budget: number | null = null;
  if (budgetRaw) {
    budget = Number(budgetRaw);
    if (!Number.isFinite(budget) || budget < 0 || !Number.isInteger(budget)) { errors.budget = "بودجه باید عدد صحیح نامنفی باشد."; budget = null; }
  }
  const managerId = one(f, "manager_id") || null;
  if (managerId && !isUuid(managerId)) errors.manager_id = "مدیر نامعتبر است.";
  const status = (one(f, "status") || "planned") as CampaignStatus;
  if (!CAMPAIGN_STATUSES.some((s) => s.value === status)) errors.status = "وضعیت نامعتبر است.";
  const memberIds = many(f, "member_ids");
  const platformIds = many(f, "platform_ids");
  if ([...memberIds, ...platformIds].some((x) => !isUuid(x))) errors.member_ids = "انتخاب نامعتبر است.";
  if (Object.keys(errors).length) return { ok: false, errors };
  const goal = one(f, "goal").slice(0, 2000) || null;
  const notes = one(f, "notes").slice(0, 4000) || null;
  const rawKpi = f.kpi;
  return {
    ok: true,
    value: { name, goal, startDate, endDate, budget, managerId, status, memberIds: [...new Set(memberIds)], platformIds: [...new Set(platformIds)], kpi: parseKpiLines(Array.isArray(rawKpi) ? rawKpi.join("\n") : rawKpi ?? ""), notes },
  };
}

export interface CampaignRow {
  id: string; name: string; goal: string | null; start_date: string | null; end_date: string | null; budget: number | null;
  manager_id: string | null; manager: string | null; status: CampaignStatus; kpi: CampaignKpi[]; notes: string | null;
  member_ids: string[]; members: string[]; platform_ids: string[]; platforms: string[];
  content_count: number; task_count: number; created_at: string;
}

const SELECT = `
  select c.id, c.name, c.goal, c.start_date::text as start_date, c.end_date::text as end_date, c.budget::float8 as budget,
         c.manager_id, m.full_name as manager, c.status, c.kpi, c.notes, c.created_at,
         coalesce((select array_agg(cm.user_id order by u.full_name) from campaign_members cm join users u on u.id = cm.user_id where cm.campaign_id = c.id), '{}') as member_ids,
         coalesce((select array_agg(u.full_name order by u.full_name) from campaign_members cm join users u on u.id = cm.user_id where cm.campaign_id = c.id), '{}') as members,
         coalesce((select array_agg(cp.platform_id order by p.sort_order) from campaign_platforms cp join platforms p on p.id = cp.platform_id where cp.campaign_id = c.id), '{}') as platform_ids,
         coalesce((select array_agg(p.name order by p.sort_order) from campaign_platforms cp join platforms p on p.id = cp.platform_id where cp.campaign_id = c.id), '{}') as platforms,
         (select count(*)::int from content_items ci where ci.campaign_id = c.id and ci.deleted_at is null) as content_count,
         (select count(*)::int from tasks t where t.campaign_id = c.id and t.deleted_at is null) as task_count
    from campaigns c left join users m on m.id = c.manager_id`;

export async function listCampaigns(db: Db, f: { status?: string } = {}): Promise<CampaignRow[]> {
  const params: unknown[] = [];
  let where = `c.deleted_at is null`;
  if (f.status) { params.push(f.status); where += ` and c.status = $1`; }
  return db.query<CampaignRow>(`${SELECT} where ${where} order by coalesce(c.start_date, c.created_at::date) desc limit 200`, params);
}

export async function getCampaign(db: Db, id: string): Promise<CampaignRow | null> {
  const [r] = await db.query<CampaignRow>(`${SELECT} where c.id = $1 and c.deleted_at is null`, [id]);
  return r ?? null;
}

const snap = (i: CampaignInput) => ({
  name: i.name, goal: i.goal, start_date: i.startDate, end_date: i.endDate, budget: i.budget, manager_id: i.managerId, status: i.status,
  member_ids: [...i.memberIds].sort(), platform_ids: [...i.platformIds].sort(), kpi: i.kpi, notes: i.notes,
});

async function checkRefs(db: Db, i: CampaignInput) {
  const people = [...new Set([...i.memberIds, ...(i.managerId ? [i.managerId] : [])])];
  if (people.length) {
    const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from users where id = any($1::uuid[]) and deleted_at is null`, [uuidArray(people)]);
    if (n !== people.length) throw new DomainError("یکی از افراد انتخاب‌شده پیدا نشد.");
  }
  if (i.platformIds.length) {
    const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from platforms where id = any($1::uuid[])`, [uuidArray(i.platformIds)]);
    if (n !== i.platformIds.length) throw new DomainError("یکی از پلتفرم‌ها پیدا نشد.");
  }
}

async function saveRelations(db: Db, id: string, i: CampaignInput) {
  await db.query(`delete from campaign_members where campaign_id = $1`, [id]);
  await db.query(`delete from campaign_platforms where campaign_id = $1`, [id]);
  if (i.memberIds.length) await db.query(`insert into campaign_members (campaign_id, user_id) select $1, unnest($2::uuid[])`, [id, uuidArray(i.memberIds)]);
  if (i.platformIds.length) await db.query(`insert into campaign_platforms (campaign_id, platform_id) select $1, unnest($2::uuid[])`, [id, uuidArray(i.platformIds)]);
}

export async function createCampaign(db: Db, i: CampaignInput, actorId: string): Promise<string> {
  return db.tx(async (tx) => {
    await checkRefs(tx, i);
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into campaigns (name, goal, start_date, end_date, budget, manager_id, status, kpi, notes, created_by)
       values ($1, $2, $3::date, $4::date, $5, $6, $7, $8::jsonb, $9, $10) returning id`,
      [i.name, i.goal, i.startDate, i.endDate, i.budget, i.managerId, i.status, JSON.stringify(i.kpi), i.notes, actorId]);
    await saveRelations(tx, id, i);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "campaign.create", entityType: "campaign", entityId: id, next: snap(i) });
    return id;
  });
}

export async function updateCampaign(db: Db, id: string, i: CampaignInput, actorId: string): Promise<void> {
  await db.tx(async (tx) => {
    const before = await getCampaign(tx, id);
    if (!before) throw new DomainError("کمپین پیدا نشد.");
    await checkRefs(tx, i);
    await tx.query(
      `update campaigns set name = $2, goal = $3, start_date = $4::date, end_date = $5::date, budget = $6, manager_id = $7, status = $8, kpi = $9::jsonb, notes = $10 where id = $1`,
      [id, i.name, i.goal, i.startDate, i.endDate, i.budget, i.managerId, i.status, JSON.stringify(i.kpi), i.notes]);
    await saveRelations(tx, id, i);
    const prev = snap({
      name: before.name, goal: before.goal, startDate: before.start_date, endDate: before.end_date, budget: before.budget, managerId: before.manager_id,
      status: before.status, memberIds: before.member_ids, platformIds: before.platform_ids, kpi: before.kpi, notes: before.notes,
    });
    const d = diff(prev, snap(i));
    if (d) await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "campaign.update", entityType: "campaign", entityId: id, ...d });
  });
}

/** Soft delete; content and tasks keep their history but lose the link in lists. */
export async function deleteCampaign(db: Db, id: string, actorId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new DomainError("دلیل حذف را بنویسید.");
  const rows = await db.query(`update campaigns set deleted_at = now() where id = $1 and deleted_at is null returning id`, [id]);
  if (!rows.length) throw new DomainError("کمپین پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "campaign.delete", entityType: "campaign", entityId: id, reason });
}

export interface CampaignPerformance {
  content: { planned_unique: number; planned_slots: number; published: number; not_published: number; unreported: number; eligible: number; calendar_achievement: number | null; avg_quality: number | null; scored: number };
  tasks: { total: number; completed: number; due: number; on_time: number; overdue: number; on_time_rate: number | null };
  platforms: { platform: string; planned: number; published: number; not_published: number; unreported: number }[];
  items: { id: string; title: string; publish_date: string; stage: string; platforms: string }[];
  task_list: { id: string; title: string; assignee: string | null; deadline: string | null; status: string; late: boolean }[];
}

/**
 * The campaign's own performance. The same definitions as the weekly
 * report: unreported publications are excluded from the achievement rate,
 * a zero denominator gives null, missing scores are not zero.
 */
export async function campaignPerformance(db: Db, id: string, now = new Date()): Promise<CampaignPerformance> {
  const slots = await db.query<{ platform: string; status: string | null }>(
    `select p.name as platform, pr.status from content_items c
       join content_platforms cp on cp.content_id = c.id join platforms p on p.id = cp.platform_id
       left join publication_records pr on pr.content_id = c.id and pr.platform_id = cp.platform_id
      where c.campaign_id = $1 and c.deleted_at is null and c.status <> 'cancelled'`, [id]);
  const published = (s: string | null) => s === "published" || s === "published_late";
  const byPlatform = new Map<string, CampaignPerformance["platforms"][number]>();
  for (const s of slots) {
    const p = byPlatform.get(s.platform) ?? { platform: s.platform, planned: 0, published: 0, not_published: 0, unreported: 0 };
    p.planned++;
    if (published(s.status)) p.published++;
    else if (s.status === "not_published") p.not_published++;
    else if (!s.status) p.unreported++;
    byPlatform.set(s.platform, p);
  }
  const pubN = slots.filter((s) => published(s.status)).length;
  const notN = slots.filter((s) => s.status === "not_published").length;
  const [q] = await db.query<{ avg: number | null; n: number }>(
    `select round(avg(s.score)::numeric, 1)::float8 as avg, count(distinct s.content_id)::int as n
       from quality_scores s join content_items c on c.id = s.content_id where c.campaign_id = $1 and c.deleted_at is null`, [id]);
  const items = await db.query<CampaignPerformance["items"][number]>(
    `select c.id, c.title, c.publish_date::text as publish_date, ws.name as stage,
            coalesce((select string_agg(p.name, '، ' order by p.sort_order) from content_platforms cp join platforms p on p.id = cp.platform_id where cp.content_id = c.id), '') as platforms
       from content_items c join workflow_stages ws on ws.key = c.stage
      where c.campaign_id = $1 and c.deleted_at is null and c.status <> 'cancelled' order by c.publish_date`, [id]);
  const taskList = await db.query<CampaignPerformance["task_list"][number] & { completed_at: string | null }>(
    `select t.id, t.title, u.full_name as assignee, t.deadline, t.status, t.completed_at,
            (t.deadline is not null and ((t.completed_at is null and t.status not in ('completed', 'cancelled') and t.deadline < $2::timestamptz)
              or (t.completed_at is not null and t.completed_at > t.deadline))) as late
       from tasks t left join users u on u.id = t.assignee_id
      where t.campaign_id = $1 and t.deleted_at is null and t.status <> 'cancelled' order by t.deadline nulls last`, [id, now.toISOString()]);
  const nowMs = now.getTime();
  const due = taskList.filter((t) => t.status === "completed" || (t.deadline && new Date(t.deadline).getTime() < nowMs));
  const onTime = due.filter((t) => t.status === "completed" && (!t.deadline || !t.completed_at || new Date(t.completed_at) <= new Date(t.deadline)));
  return {
    content: {
      planned_unique: items.length, planned_slots: slots.length, published: pubN, not_published: notN,
      unreported: slots.filter((s) => !s.status).length, eligible: pubN + notN, calendar_achievement: pct(pubN, pubN + notN),
      avg_quality: q?.avg ?? null, scored: q?.n ?? 0,
    },
    tasks: {
      total: taskList.length, completed: taskList.filter((t) => t.status === "completed").length, due: due.length, on_time: onTime.length,
      overdue: taskList.filter((t) => t.late && t.status !== "completed").length, on_time_rate: pct(onTime.length, due.length),
    },
    platforms: [...byPlatform.values()],
    items,
    task_list: taskList.map(({ completed_at: _c, ...t }) => t),
  };
}
