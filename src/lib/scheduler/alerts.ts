/**
 * Alert engine. Each rule is evaluated every tick; dedupe keys make a
 * given alert fire once (plus the configured repeats). Quiet hours hold
 * back non-critical alerts.
 */
import { addDays, minutesOf, tehranNow } from "../dates";
import type { Db } from "../db-types";
import { enqueueText, getTemplates } from "../repo/notifications";
import { listAlertRules, type AlertRuleRow } from "../repo/schedules";
import { render, type TemplateKey } from "../messages/templates";

function inQuiet(rule: AlertRuleRow, minutes: number): boolean {
  if (rule.level === "critical") return false;
  const s = minutesOf(rule.quiet_start), e = minutesOf(rule.quiet_end);
  return s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

const fmt = (d: string | Date) => new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(d));

async function admins(db: Db): Promise<string[]> {
  return (await db.query<{ id: string }>(`select id from users where role = 'ADMIN' and status = 'active' and deleted_at is null`)).map((r) => r.id);
}

/** Recipient ids for a rule, given the people involved in the subject. */
async function recipients(db: Db, rule: AlertRuleRow, who: { assignee?: string | null; publisher?: string | null; producer?: string | null }): Promise<string[]> {
  const out = new Set<string>();
  if (rule.recipients.includes("assignee") && who.assignee) out.add(who.assignee);
  if (rule.recipients.includes("publisher") && who.publisher) out.add(who.publisher);
  if (rule.recipients.includes("producer") && who.producer) out.add(who.producer);
  if (rule.recipients.includes("manager") && who.assignee) {
    const [m] = await db.query<{ manager_id: string | null }>(`select manager_id from users where id = $1`, [who.assignee]);
    if (m?.manager_id) out.add(m.manager_id);
  }
  if (rule.recipients.includes("admins")) for (const a of await admins(db)) out.add(a);
  return [...out];
}

export async function evaluateAlerts(db: Db, now: Date): Promise<number> {
  const rules = new Map((await listAlertRules(db)).map((r) => [r.key, r]));
  const templates = await getTemplates(db);
  const { date, minutes } = tehranNow(now);
  const nowIso = now.toISOString();
  let created = 0;

  const fire = async (rule: AlertRuleRow, userIds: string[], vars: Record<string, string>, dedupe: string) => {
    for (const u of userIds) {
      const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for($1, $2) as on`, [rule.feature_key, u]);
      if (!on) continue;
      const level = rule.level === "critical" ? "🔴 " : rule.level === "warning" ? "" : "";
      if (await enqueueText(db, u, level + render(templates[`alert.${rule.key}` as TemplateKey], vars), `alert:${dedupe}:${u}`, { kind: `alert.${rule.key}`, featureKey: rule.feature_key, runAt: now })) created++;
    }
  };
  /** Next round for a repeating alert, or null when nothing is due (first alert, then every interval). */
  const nextRound = async (rule: AlertRuleRow, prefix: string): Promise<number | null> => {
    const full = `alert:${prefix}:`;
    const [r] = await db.query<{ rounds: number; last: string | null }>(
      `select count(distinct split_part(substr(dedupe_key, $1::int + 1), ':', 1))::int as rounds, max(run_at) as last
         from notification_jobs where left(dedupe_key, $1::int) = $2`, [full.length, full]);
    if (!r.rounds) return 0;
    if (r.rounds > rule.repeat_count) return null;
    if (r.last && new Date(r.last).getTime() + rule.repeat_interval_minutes * 60_000 > now.getTime()) return null;
    return r.rounds;
  };
  const active = (key: string) => {
    const r = rules.get(key);
    return r && r.is_active && !inQuiet(r, minutes) ? r : null;
  };

  // Deadline approaching.
  let rule = active("deadline_soon");
  if (rule) {
    const tasks = await db.query<{ id: string; title: string; assignee_id: string; deadline: string }>(
      `select id, title, assignee_id, deadline from tasks
        where deleted_at is null and recurrence is null and assignee_id is not null and status not in ('completed', 'cancelled')
          and deadline > $1::timestamptz and deadline <= $1::timestamptz + make_interval(mins => $2::int)`, [nowIso, rule.threshold_minutes]);
    for (const t of tasks) await fire(rule, await recipients(db, rule, { assignee: t.assignee_id }), { task: t.title, deadline: fmt(t.deadline) }, `deadline_soon:${t.id}:${new Date(t.deadline).toISOString()}`);
  }

  // Overdue tasks, with repeats.
  rule = active("task_overdue");
  if (rule) {
    const tasks = await db.query<{ id: string; title: string; assignee_id: string | null; assignee: string | null; deadline: string }>(
      `select t.id, t.title, t.assignee_id, u.full_name as assignee, t.deadline
         from tasks t left join users u on u.id = t.assignee_id
        where t.deleted_at is null and t.recurrence is null and t.status not in ('completed', 'cancelled')
          and t.deadline < $1::timestamptz - make_interval(mins => $2::int)
          and t.deadline > $1::timestamptz - interval '14 days'`, [nowIso, rule.threshold_minutes]);
    for (const t of tasks) {
      const round = await nextRound(rule, `task_overdue:${t.id}`);
      if (round === null) continue;
      await fire(rule, await recipients(db, rule, { assignee: t.assignee_id }), { task: t.title, assignee: t.assignee ?? "بدون مسئول", deadline: fmt(t.deadline) }, `task_overdue:${t.id}:${round}`);
    }
  }

  // Tomorrow's content not ready (checked once the threshold time of day has passed).
  rule = active("content_tomorrow_not_ready");
  if (rule && minutes >= rule.threshold_minutes) {
    const tomorrow = addDays(date, 1);
    const items = await db.query<{ id: string; title: string; producer_id: string | null; stage_name: string }>(
      `select c.id, c.title, c.producer_id, ws.name as stage_name
         from content_items c join workflow_stages ws on ws.key = c.stage
        where c.deleted_at is null and c.status = 'active' and c.publish_date = $1::date
          and ws.sort_order < (select sort_order from workflow_stages where is_publication limit 1)`, [tomorrow]);
    for (const c of items) await fire(rule, await recipients(db, rule, { producer: c.producer_id, assignee: c.producer_id }), { content: c.title, stage: c.stage_name }, `tomorrow:${c.id}:${tomorrow}`);
  }

  // Today's publication not reported.
  rule = active("publication_unreported");
  if (rule) {
    const slots = await db.query<{ content_id: string; title: string; platform_id: string; platform: string; publisher_id: string | null; due: string }>(
      `select c.id as content_id, c.title, p.id as platform_id, p.name as platform, c.publisher_id,
              to_char(coalesce(x.publish_time, c.publish_time, '18:00'::time), 'HH24:MI') as due
         from content_items c join content_platforms x on x.content_id = c.id join platforms p on p.id = x.platform_id
        where c.deleted_at is null and c.status <> 'cancelled' and c.publish_date = $1::date
          and not exists (select 1 from publication_records r where r.content_id = c.id and r.platform_id = p.id)`, [date]);
    for (const s of slots) {
      if (minutes - minutesOf(s.due) - rule.threshold_minutes < 0) continue;
      const round = await nextRound(rule, `pub_unreported:${s.content_id}:${s.platform_id}`);
      if (round === null) continue;
      let to = await recipients(db, rule, { publisher: s.publisher_id, assignee: s.publisher_id });
      if (!s.publisher_id && rule.recipients.includes("publisher")) {
        const owners = await db.query<{ user_id: string }>(
          `select up.user_id from user_platforms up join users u on u.id = up.user_id where up.platform_id = $1 and u.status = 'active' and u.deleted_at is null`, [s.platform_id]);
        to = [...new Set([...to, ...owners.map((o) => o.user_id)])];
      }
      await fire(rule, to, { content: s.title, platform: s.platform }, `pub_unreported:${s.content_id}:${s.platform_id}:${round}`);
    }
  }

  // Daily reports not submitted: one digest per admin per day.
  rule = active("report_missing");
  if (rule) {
    const missing = await db.query<{ full_name: string; title: string }>(
      `select u.full_name, t.title from daily_reports d join users u on u.id = d.user_id join report_templates t on t.id = d.template_id
        where d.report_date = $1::date and d.status in ('pending', 'in_progress') and t.kind = 'checkout'
          and d.created_at < $2::timestamptz - make_interval(mins => $3::int)
        order by u.full_name`, [date, nowIso, rule.threshold_minutes]);
    if (missing.length) {
      await fire(rule, await recipients(db, rule, {}), { title: missing[0].title, people: missing.map((m) => `• ${m.full_name}`).join("\n") }, `report_missing:${date}`);
    }
  }

  // Delivery failures in the last hour.
  rule = active("delivery_failure");
  if (rule) {
    const [{ n }] = await db.query<{ n: number }>(
      `select count(*)::int as n from notification_jobs where status = 'failed' and updated_at > $1::timestamptz - interval '1 hour'`, [nowIso]);
    if (n >= 3) await fire(rule, await recipients(db, rule, {}), { count: String(n) }, `delivery_failure:${date}:${Math.floor(minutes / 60)}`);
  }

  // Open dependencies close to the dependent task's deadline.
  rule = active("dependency_pending");
  if (rule) {
    const deps = await db.query<{ id: string; title: string; assignee_id: string; dependency: string }>(
      `select t.id, t.title, t.assignee_id, d.title as dependency
         from tasks t join task_dependencies td on td.task_id = t.id join tasks d on d.id = td.depends_on_task_id
        where t.deleted_at is null and t.assignee_id is not null and t.status not in ('completed', 'cancelled')
          and d.status not in ('completed', 'cancelled')
          and t.deadline between $1::timestamptz and $1::timestamptz + make_interval(mins => $2::int)`, [nowIso, rule.threshold_minutes]);
    for (const d of deps) await fire(rule, await recipients(db, rule, { assignee: d.assignee_id }), { task: d.title, dependency: d.dependency }, `dependency:${d.id}:${date}`);
  }

  return created;
}
