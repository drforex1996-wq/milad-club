import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { before, describe, test } from "node:test";
import "../../src/lib/phases";
import { parseContentInput, parseTaskInput } from "../../src/lib/calendar/validation";
import { addDays, tehranInstant } from "../../src/lib/dates";
import type { Db } from "../../src/lib/db-types";
import { buildExport } from "../../src/lib/export/datasets";
import { buildXlsx } from "../../src/lib/export/xlsx";
import { jalaliToGregorian } from "../../src/lib/calendar/csv";
import { compositeScore, computePeriod, pct } from "../../src/lib/kpi/period";
import { parseMemberInput } from "../../src/lib/members/validation";
import { buildReport, weeklyPeriod } from "../../src/lib/phase4/reports";
import { createBotStore } from "../../src/lib/repo/bot-store";
import { createContent } from "../../src/lib/repo/content";
import { setFeatureEnabled } from "../../src/lib/repo/features";
import { createMember } from "../../src/lib/repo/members";
import { recordOffCalendar, recordPublication } from "../../src/lib/repo/publication";
import { createTask, reportBlocker, setTaskStatus } from "../../src/lib/repo/tasks";
import { lastHeartbeat, tick } from "../../src/lib/scheduler/tick";
import { handleUpdate, type BotDeps } from "../../src/lib/telegram/bot";
import type { TelegramClient } from "../../src/lib/telegram/client";
import type { TgUpdate } from "../../src/lib/telegram/types";
import { freshDatabase, pgAvailable } from "../support/psql-db";

const skip = !pgAvailable() && "PostgreSQL not reachable";
// Week of Saturday 2026-12-05 … Thursday 2026-12-10; report on Friday 2026-12-11.
const SAT = "2026-12-05", THU = "2026-12-10", FRI = "2026-12-11";
const at = (d: string, t: string) => tehranInstant(d, t);

class FakeTelegram implements TelegramClient {
  calls: { method: string; params: Record<string, any> }[] = [];
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    this.calls.push({ method, params: params as Record<string, any> });
    return { message_id: 100 + this.calls.length } as T;
  }
  sent(chat: number) { return this.calls.filter((c) => c.params.chat_id === chat && (c.method === "sendMessage" || c.method === "editMessageText")); }
}

describe("phase 4 integration", { skip }, () => {
  let db: Db;
  const tg = new FakeTelegram();
  let now = at(FRI, "08:00");
  let deps: BotDeps;
  let admin: string, admin2: string, a: string, b: string, ig: string, bale: string, c1: string;
  let seq = 70_000;

  before(async () => {
    process.env.APP_URL = "https://panel.test";
    db = freshDatabase("mc_it_phase4");
    deps = { store: createBotStore(db), db, tg, panelUrl: "https://panel.test", now: () => now, phase: 4 };
    const m = (o: Record<string, string | string[]>) => { const r = parseMemberInput({ work_days: ["6", "0", "1", "2", "3", "4"], ...o }); if (!r.ok) throw new Error("m"); return r.value; };
    admin = await createMember(db, m({ full_name: "مدیر", role: "ADMIN", email: "a@t.t" }), null);
    admin2 = await createMember(db, m({ full_name: "مدیر دوم", role: "ADMIN", email: "b@t.t" }), null);
    a = await createMember(db, m({ full_name: "عضو الف" }), admin);
    b = await createMember(db, m({ full_name: "عضو ب" }), admin);
    for (const [u, t] of [[admin, 1], [admin2, 2], [a, 3], [b, 4]] as const) await db.query(`insert into telegram_accounts (user_id, telegram_user_id, chat_id) values ($1, $2, $2)`, [u, t]);
    for (const f of ["daily_warmup", "daily_checkout", "delay_alerts"]) await setFeatureEnabled(db, f, false, admin);
    await setFeatureEnabled(db, "quality_scoring", true, admin);
    [{ id: ig }, { id: bale }] = await db.query<{ id: string }>(`select id from platforms where key in ('instagram', 'bale') order by sort_order`);

    const task = async (title: string, who: string, date: string) => {
      const r = parseTaskInput({ title, assignee_id: who, deadline_date: date, deadline_time: "17:00" }, tehranInstant);
      if (!r.ok) throw new Error("t");
      return createTask(db, r.value, admin);
    };
    // A: one on time, one late (no blocker → attributable). B: one late with an approval blocker (external).
    const t1 = await task("به‌موقع", a, "2026-12-07");
    await db.query(`update tasks set status = 'completed', completed_at = $2 where id = $1`, [t1, at("2026-12-07", "12:00").toISOString()]);
    const t2 = await task("دیر", a, "2026-12-08");
    await db.query(`update tasks set status = 'completed', completed_at = $2 where id = $1`, [t2, at("2026-12-09", "10:00").toISOString()]);
    const t3 = await task("منتظر تأیید", b, "2026-12-08");
    await reportBlocker(db, { userId: b, category: "approval", taskId: t3, source: "bot" });
    const t4 = await task("لغو شده", b, "2026-12-08");
    await setTaskStatus(db, t4, "cancelled", { userId: admin, isAdmin: true });
    await task("آینده", a, "2026-12-20");

    const content = async (title: string, date: string, platforms: string[], producer: string) => {
      const r = parseContentInput({ title, publish_date: date, platform_ids: platforms, producer_id: producer, publisher_id: admin }, tehranInstant);
      if (!r.ok) throw new Error("c");
      return createContent(db, r.value, admin);
    };
    c1 = await content("دو پلتفرمی", "2026-12-06", [ig, bale], a);
    await content("بدون گزارش", "2026-12-07", [ig], b);
    const c3 = await content("لغو شده", "2026-12-07", [ig], b);
    await db.query(`update content_items set status = 'cancelled' where id = $1`, [c3]);
    const actor = { userId: admin, isAdmin: true };
    await recordPublication(db, { contentId: c1, platformId: ig, status: "published" }, actor);
    await recordPublication(db, { contentId: c1, platformId: bale, status: "not_published", reason: "no_approval" }, actor);
    await recordOffCalendar(db, { platformId: ig, title: "استوری", date: "2026-12-08", postUrl: null }, actor);
    await db.query(`insert into quality_scores (content_id, evaluator_id, mode, score) values ($1, $2, 'overall', 8)`, [c1, admin]);
    const [{ id: tpl }] = await db.query<{ id: string }>(`select id from report_templates where key = 'checkout'`);
    await db.query(`insert into daily_reports (template_id, user_id, report_date, status) values ($1, $2, '2026-12-07', 'submitted'), ($1, $3, '2026-12-07', 'pending')`, [tpl, a, b]);
  });

  test("KPI definitions on known data", async () => {
    const k = await computePeriod(db, SAT, THU, at(FRI, "08:00"));
    assert.deepEqual([k.tasks.planned, k.tasks.due, k.tasks.on_time, k.tasks.cancelled, k.tasks.on_time_rate], [3, 3, 1, 1, 33.3], "cancelled excluded; future task not in period");
    assert.equal(k.content.planned_unique, 2, "cancelled content excluded");
    assert.equal(k.content.planned_slots, 3, "one content on two platforms = two publications");
    assert.deepEqual([k.content.published_slots, k.content.eligible_slots, k.content.unreported_slots, k.content.calendar_achievement], [1, 2, 1, 50]);
    assert.equal(k.content.off_calendar, 1);
    const p = Object.fromEntries(k.platforms.map((x) => [x.platform_id, x]));
    assert.deepEqual([p[ig].planned, p[ig].published, p[ig].unreported], [2, 1, 1]);
    assert.deepEqual([p[bale].planned, p[bale].not_published], [1, 1]);
    assert.ok(k.platforms.some((x) => x.platform === "ایتا" && x.planned === 0), "platforms without plans still listed");
    assert.deepEqual([k.reporting.expected, k.reporting.submitted, k.reporting.compliance], [2, 1, 50]);
    assert.equal(k.quality.avg, 8);
    assert.deepEqual([k.delays.attributable, k.delays.external], [1, 2], "late task without blocker vs approval blocker + approval-delayed publication");
    assert.equal(k.management.approval_delayed_publications, 1);
    const ma = k.members.find((m) => m.user_id === a)!;
    const mb = k.members.find((m) => m.user_id === b)!;
    assert.deepEqual([ma.on_time_rate, ma.attributable_delays, ma.avg_quality, ma.reporting_rate], [50, 1, 8, 100]);
    assert.deepEqual([mb.on_time_rate, mb.attributable_delays, mb.external_delays, mb.avg_quality, mb.reporting_rate], [0, 0, 1, null, 0]);
    assert.equal(k.members.find((m) => m.user_id === admin2)!.on_time_rate, null, "no tasks → no rate, not 0%");
  });

  test("empty periods give no rates instead of 0% (division by zero)", async () => {
    const k = await computePeriod(db, "2025-01-01", "2025-01-07");
    assert.deepEqual([k.tasks.on_time_rate, k.content.calendar_achievement, k.reporting.compliance, k.quality.avg], [null, null, null, null]);
    assert.equal(pct(0, 0), null);
    assert.equal(compositeScore({ on_time_rate: null, reporting_rate: null, avg_quality: null }, null, { on_time: 1 }), null);
    assert.equal(compositeScore({ on_time_rate: 50, reporting_rate: null, avg_quality: 8 }, null, { on_time: 1, quality: 1, reporting: 5 }), 65);
  });

  test("weekly period defaults to Saturday–Thursday when sent on Friday", async () => {
    assert.deepEqual(await weeklyPeriod(db, FRI), { from: SAT, to: THU });
  });

  test("Friday 09:00: summary in Telegram for selected admins, stored report, drill-down menus", async () => {
    await db.query(`update system_settings set value = $1::jsonb where key = 'weekly_report_admin_ids'`, [JSON.stringify([admin])]);
    now = at(FRI, "09:00");
    const r = await tick(db, tg, now, { sleepMs: 0 });
    assert.deepEqual(r.errors, []);
    assert.equal((await lastHeartbeat(db))?.toISOString(), now.toISOString(), "scheduler heartbeat recorded for the dashboard warning");
    const msg = tg.sent(1).find((c) => /گزارش مدیریتی هفته/.test(c.params.text))!;
    assert.ok(msg, "sent to the selected admin");
    assert.match(msg.params.text, /تحقق تقویم: ۵۰٪/);
    assert.match(msg.params.text, /۱ از ۲ انتشار گزارش‌شده/);
    assert.match(msg.params.text, /۱ بدون گزارش/);
    assert.equal(tg.sent(2).filter((c) => /گزارش مدیریتی هفته/.test(c.params.text)).length, 0, "not sent to unselected admins");
    const buttons = msg.params.reply_markup.inline_keyboard.flat();
    assert.deepEqual(buttons.map((x: any) => x.text), ["📄 مشاهده گزارش کامل", "👥 عملکرد اعضا", "📱 عملکرد پلتفرم‌ها", "⏰ بررسی تأخیرها", "📊 مقایسه دوره قبل", "⬇️ دریافت خروجی"]);
    const [stored] = await db.query<{ period_from: string; period_to: string }>(`select period_from::text, period_to::text from weekly_reports`);
    assert.deepEqual(stored, { period_from: SAT, period_to: THU });
    assert.equal((await db.query(`select 1 from performance_metrics`)).length >= 2, true, "member snapshots kept");
    for (const [i, expect] of [[1, /عملکرد اعضا[\s\S]*عضو الف/], [2, /بله[\s\S]*منتشرنشده ۱/], [3, /قابل انتساب به فرد: ۱/], [4, /مقایسه با دوره قبل/]] as const) {
      const data = buttons[i].callback_data;
      await handleUpdate({ update_id: ++seq, callback_query: { id: `q${seq}`, from: { id: 1, is_bot: false, first_name: "x" }, data, message: { message_id: 5, chat: { id: 1, type: "private" }, date: 0 } } } as TgUpdate, deps);
      assert.match(tg.sent(1).at(-1)!.params.text, expect);
    }
    // Members cannot open management reports.
    tg.calls = [];
    await handleUpdate({ update_id: ++seq, callback_query: { id: `q${seq}`, from: { id: 3, is_bot: false, first_name: "x" }, data: buttons[1].callback_data, message: { message_id: 5, chat: { id: 3, type: "private" }, date: 0 } } } as TgUpdate, deps);
    assert.ok(tg.calls.some((c) => c.method === "answerCallbackQuery" && c.params.show_alert));
  });

  test("comparison with the previous week", async () => {
    const d = await buildReport(db, "weekly", SAT, THU, now);
    assert.equal(d.comparison.content, 2);
    assert.equal(d.comparison.calendar_achievement, null, "previous week had no data: no fake delta");
    assert.ok(d.outlook.risks.length >= 0);
  });

  test("monthly report on the first day of the Jalali month (module off by default)", async () => {
    const day1 = jalaliToGregorian(1405, 10, 1);
    now = at(day1, "09:00");
    await tick(db, tg, now, { sleepMs: 0 });
    assert.equal((await db.query(`select 1 from notification_jobs where kind = 'schedule.monthly_report'`)).length, 0);
    await setFeatureEnabled(db, "monthly_report", true, admin);
    now = at(day1, "09:05");
    tg.calls = [];
    await tick(db, tg, now, { sleepMs: 0 });
    assert.ok(tg.sent(1).some((c) => /گزارش مدیریتی ماه/.test(c.params.text)));
    const [m] = await db.query<{ jalali_month: number }>(`select jalali_month from monthly_reports`);
    assert.equal(m.jalali_month, 9, "covers the previous month (Azar)");
  });

  test("exports: every type builds; xlsx opens with the expected sheets", async () => {
    for (const type of ["daily", "weekly", "monthly", "platform", "publication", "delays", "quality", "approvals"] as const) {
      const r = await buildExport(db, type, { from: SAT, to: THU });
      assert.ok(r.sheets.length > 0 && r.sheets.every((s) => s.rows.length >= 1), type);
    }
    await assert.rejects(buildExport(db, "individual", { from: SAT, to: THU }), /عضو/);
    const ind = await buildExport(db, "individual", { from: SAT, to: THU, userId: a });
    assert.equal(ind.sheets[0].rows[1][0], "عضو الف");
    const { sheets } = await buildExport(db, "weekly", { from: SAT, to: THU });
    writeFileSync("/tmp/mc-weekly.xlsx", buildXlsx(sheets));
    const out = execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile('/tmp/mc-weekly.xlsx');assert z.testzip() is None;print(len([n for n in z.namelist() if n.startswith('xl/worksheets/')]))"]).toString().trim();
    assert.equal(out, "4");
  });
});
