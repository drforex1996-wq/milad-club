import type { Db } from "../db-types";
import { isAutomationPaused } from "../repo/notifications";
import type { TelegramClient } from "../telegram/client";
import { evaluateAlerts } from "./alerts";
import { planAdminSchedules, planCustomReports, planMemberSchedules, planRecurringTasks, planReminders } from "./planner";
import { runWorker } from "./worker";

/** Extra planning steps registered by later phases (approval reminders, weekly reports …). */
const EXTRA_PLANNERS: ((db: Db, now: Date) => Promise<number>)[] = [];
export function registerPlanner(fn: (db: Db, now: Date) => Promise<number>) {
  EXTRA_PLANNERS.push(fn);
}

export interface TickResult {
  paused: boolean;
  planned: number;
  alerts: number;
  recurring: number;
  sent: number;
  skipped: number;
  failed: number;
  retried: number;
  errors: string[];
}

/**
 * One scheduler run. Safe to call often and concurrently: jobs are
 * deduplicated on insert and claimed with SKIP LOCKED. A missed run is
 * caught up by the next one inside each schedule's catch-up window.
 */
export async function tick(db: Db, tg: TelegramClient, now = new Date(), opts: { workerLimit?: number; sleepMs?: number } = {}): Promise<TickResult> {
  const r: TickResult = { paused: false, planned: 0, alerts: 0, recurring: 0, sent: 0, skipped: 0, failed: 0, retried: 0, errors: [] };
  const step = async (name: string, fn: () => Promise<number>) => {
    try { return await fn(); } catch (err) { r.errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`); return 0; }
  };
  // Heartbeat: the dashboard warns when the external scheduler stops calling.
  await step("heartbeat", async () => {
    await db.query(
      `insert into system_settings (key, value) values ('scheduler_heartbeat', jsonb_build_object('at', $1::text))
       on conflict (key) do update set value = excluded.value`, [now.toISOString()]);
    return 0;
  });
  r.paused = await isAutomationPaused(db);
  if (!r.paused) {
    r.recurring = await step("recurring", () => planRecurringTasks(db, now));
    r.planned += await step("member schedules", () => planMemberSchedules(db, now));
    r.planned += await step("custom reports", () => planCustomReports(db, now));
    r.planned += await step("admin schedules", () => planAdminSchedules(db, now));
    r.planned += await step("reminders", () => planReminders(db, now));
    for (const p of EXTRA_PLANNERS) r.planned += await step("extra", () => p(db, now));
    r.alerts = await step("alerts", () => evaluateAlerts(db, now));
  }
  try {
    const w = await runWorker(db, tg, now, opts.workerLimit ?? 25, { sleepMs: opts.sleepMs });
    Object.assign(r, w);
  } catch (err) {
    r.errors.push(`worker: ${err instanceof Error ? err.message : String(err)}`);
  }
  return r;
}

/** Last scheduler run, or null if it has never run. */
export async function lastHeartbeat(db: Db): Promise<Date | null> {
  const [r] = await db.query<{ at: string | null }>(`select value->>'at' as at from system_settings where key = 'scheduler_heartbeat'`);
  return r?.at ? new Date(r.at) : null;
}
