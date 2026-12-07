import { minutesOf, tehranNow } from "../dates";
import type { Db } from "../db-types";
import { toJalali } from "../jalali";
import { enqueue } from "../repo/notifications";
import { registerPlanner } from "../scheduler/tick";
import { registerComposer } from "../scheduler/worker";
import { registerHandlers, registerPermissions } from "../telegram/bot";
import { answer, show, type Ctx } from "../telegram/context";
import { unpackId } from "../telegram/ids";
import { DomainError } from "../errors";
import { ensureMonthly, ensureWeekly, getStoredReport, isWeeklyRecipient, sectionView, summaryView } from "./reports";

registerPermissions({
  a_weekly: { any: ["weekly_report"], admin: true },
  a_team: { any: ["weekly_report"], admin: true },
  wr: { any: ["weekly_report", "monthly_report"], admin: true },
});

async function openSection(ctx: Ctx, args: string[]) {
  const kind = args[0] === "m" ? "monthly" : "weekly";
  const id = unpackId(args[1] ?? "");
  if (!id) throw new DomainError("داده نامعتبر است.");
  const r = await getStoredReport(ctx.db, kind, id);
  if (!r) throw new DomainError("گزارش پیدا نشد.");
  await answer(ctx);
  await show(ctx, sectionView(r.id, r.data, args[2] ?? "s"));
}

registerHandlers({
  a_weekly: async (ctx) => {
    const { id, data } = await ensureWeekly(ctx.db, tehranNow(ctx.now).date, ctx.now);
    await answer(ctx);
    await show(ctx, summaryView(id, data));
  },
  a_team: async (ctx) => {
    const { id, data } = await ensureWeekly(ctx.db, tehranNow(ctx.now).date, ctx.now);
    await answer(ctx);
    await show(ctx, sectionView(id, data, "m"));
  },
  wr: openSection,
});

registerComposer("schedule.weekly_report", async (db, job, now) => {
  if (!(await isWeeklyRecipient(db, job.user_id!))) return { skip: "not a selected weekly report recipient" };
  const { id, data } = await ensureWeekly(db, String(job.payload.date ?? tehranNow(now).date), now);
  return summaryView(id, data);
});

registerComposer("schedule.monthly_report", async (db, job, now) => {
  const { id, data } = await ensureMonthly(db, String(job.payload.date ?? tehranNow(now).date), now);
  return summaryView(id, data);
});

/** Monthly report: on the first day of each Jalali month at the schedule time. */
registerPlanner(async (db: Db, now: Date) => {
  const { date, minutes } = tehranNow(now);
  if (toJalali(date).jd !== 1) return 0;
  const [s] = await db.query<{ default_time: string; catch_up_minutes: number; is_active: boolean }>(
    `select to_char(default_time, 'HH24:MI') as default_time, catch_up_minutes, is_active from notification_schedules where key = 'monthly_report'`);
  if (!s?.is_active) return 0;
  const start = minutesOf(s.default_time);
  if (minutes < start || minutes >= start + s.catch_up_minutes) return 0;
  const admins = await db.query<{ id: string }>(
    `select u.id from users u join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null and not t.is_blocked
      where u.role = 'ADMIN' and u.status = 'active' and u.deleted_at is null and feature_enabled_for('monthly_report', u.id)`);
  let n = 0;
  for (const a of admins) {
    if (await enqueue(db, { kind: "schedule.monthly_report", userId: a.id, featureKey: "monthly_report", dedupeKey: `monthly_report:${a.id}:${date}`, payload: { date }, runAt: now })) n++;
  }
  return n;
});
