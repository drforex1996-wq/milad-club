import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { parseContentInput, parseTaskInput } from "../../src/lib/calendar/validation";
import { addDays, tehranInstant } from "../../src/lib/dates";
import type { Db } from "../../src/lib/db-types";
import { parseMemberInput } from "../../src/lib/members/validation";
import { createBotStore } from "../../src/lib/repo/bot-store";
import { commitImport, previewImport } from "../../src/lib/repo/calendar-import";
import { createJobTitle } from "../../src/lib/repo/catalog";
import { completeStage, createContent, getContent, moveContent } from "../../src/lib/repo/content";
import { setFeatureEnabled } from "../../src/lib/repo/features";
import { createMember, setMemberStatus } from "../../src/lib/repo/members";
import { setAutomationPaused } from "../../src/lib/repo/notifications";
import { publicationSummary } from "../../src/lib/repo/publication";
import { listReports } from "../../src/lib/repo/reports";
import { addHoliday, updateSchedule } from "../../src/lib/repo/schedules";
import { createTask, getTask, listBlockers } from "../../src/lib/repo/tasks";
import { tick } from "../../src/lib/scheduler/tick";
import { handleUpdate, type BotDeps } from "../../src/lib/telegram/bot";
import { TelegramApiError, type TelegramClient } from "../../src/lib/telegram/client";
import { packId } from "../../src/lib/telegram/ids";
import type { TgUpdate } from "../../src/lib/telegram/types";
import { freshDatabase, pgAvailable } from "../support/psql-db";

const skip = !pgAvailable() && "PostgreSQL not reachable";
const DAY = "2026-12-06"; // Sunday — a default working day
const at = (time: string, date = DAY) => tehranInstant(date, time);

class FakeTelegram implements TelegramClient {
  calls: { method: string; params: Record<string, any> }[] = [];
  failNext: ((method: string, params: Record<string, any>) => Error | null) | null = null;
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const err = this.failNext?.(method, params as Record<string, any>);
    if (err) { this.failNext = null; throw err; }
    this.calls.push({ method, params: params as Record<string, any> });
    return { message_id: 1000 + this.calls.length } as T;
  }
  to(chatId: number) { return this.calls.filter((c) => c.params.chat_id === chatId && (c.method === "sendMessage" || c.method === "editMessageText")); }
  lastTo(chatId: number) { const l = this.to(chatId); return l[l.length - 1]; }
  buttons(call?: { params: Record<string, any> }): { text: string; data: string }[] {
    return (call?.params.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => ({ text: b.text, data: b.callback_data ?? b.url }));
  }
  alerts() { return this.calls.filter((c) => c.method === "answerCallbackQuery" && c.params.show_alert); }
  reset() { this.calls = []; }
}

let seq = 50_000;
const tgUser = (id: number) => ({ id, is_bot: false, first_name: "T" });
const msg = (from: number, text: string): TgUpdate => ({ update_id: ++seq, message: { message_id: seq, from: tgUser(from), chat: { id: from, type: "private" }, date: 0, text } });
const photo = (from: number): TgUpdate => ({ update_id: ++seq, message: { message_id: seq, from: tgUser(from), chat: { id: from, type: "private" }, date: 0, photo: [{ file_id: "AgAD-small", file_unique_id: "u1" }, { file_id: "AgAD-big", file_unique_id: "u2", file_size: 1000 }] } });
const press = (from: number, data: string): TgUpdate => ({ update_id: ++seq, callback_query: { id: `c${seq}`, from: tgUser(from), data, message: { message_id: 7, chat: { id: from, type: "private" }, date: 0 } } });

function member(over: Record<string, string | string[]> = {}) {
  const r = parseMemberInput({ full_name: "عضو", work_days: ["6", "0", "1", "2", "3", "4"], ...over });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.value;
}

describe("phase 2 integration", { skip }, () => {
  let db: Db;
  const tg = new FakeTelegram();
  let now = at("07:00");
  let deps: BotDeps;
  let adminId: string, socialId: string, designerId: string, unlinkedId: string;
  let instagram: string, bale: string;
  let todayContent: string, tomorrowContent: string, designerTask: string, overdueTask: string;
  const ADMIN = 100, SOCIAL = 200, DESIGNER = 300;
  const run = (u: TgUpdate) => handleUpdate(u, deps);
  const runTick = () => tick(db, tg, now, { sleepMs: 0 });

  before(async () => {
    db = freshDatabase("mc_it_phase2");
    deps = { store: createBotStore(db), db, tg, panelUrl: "https://panel.test", now: () => now, phase: 2 };
    [{ id: instagram }, { id: bale }] = await db.query<{ id: string }>(`select id from platforms where key in ('instagram', 'bale') order by sort_order`);
    const smm = await createJobTitle(db, "Social Media Manager", null, null);
    adminId = await createMember(db, member({ full_name: "مدیر", role: "ADMIN", email: "a@m.test" }), null);
    socialId = await createMember(db, member({ full_name: "سوشال", job_title_id: smm, manager_id: adminId, platform_ids: [instagram] }), adminId);
    designerId = await createMember(db, member({ full_name: "گرافیست", manager_id: adminId }), adminId);
    unlinkedId = await createMember(db, member({ full_name: "بدون ربات" }), adminId);
    for (const [u, t] of [[adminId, ADMIN], [socialId, SOCIAL], [designerId, DESIGNER]] as const) {
      await db.query(`insert into telegram_accounts (user_id, telegram_user_id, chat_id) values ($1, $2, $2)`, [u, t]);
    }
    const content = (title: string, date: string, extra: Record<string, string | string[]> = {}) => {
      const r = parseContentInput({ title, publish_date: date, ...extra }, tehranInstant);
      if (!r.ok) throw new Error(JSON.stringify(r.errors));
      return r.value;
    };
    todayContent = await createContent(db, content("معرفی جشنواره", DAY, { publish_time: "12:00", platform_ids: [instagram, bale], publisher_id: socialId, producer_id: designerId }), adminId);
    tomorrowContent = await createContent(db, content("پست فردا", addDays(DAY, 1), { producer_id: designerId, platform_ids: [instagram] }), adminId);
    const task = (title: string, extra: Record<string, string | string[]>) => {
      const r = parseTaskInput({ title, ...extra }, tehranInstant);
      if (!r.ok) throw new Error(JSON.stringify(r.errors));
      return r.value;
    };
    designerTask = await createTask(db, task("طراحی بنر", { assignee_id: designerId, deadline_date: DAY, deadline_time: "18:00" }), adminId);
    overdueTask = await createTask(db, task("کار معوق", { assignee_id: socialId, deadline_date: addDays(DAY, -1), deadline_time: "17:00" }), adminId);
    await runTick(); // sends the "new task" notices queued above
    tg.reset();
  });

  describe("morning warm-up", () => {
    test("nothing is sent before the member's time", async () => {
      now = at("07:59");
      const r = await runTick();
      assert.equal(tg.calls.filter((c) => c.method === "sendMessage" && /صبح بخیر/.test(c.params.text)).length, 0);
      assert.deepEqual(r.errors, []);
    });

    test("08:00 sends one warm-up per linked, active member with today, tomorrow, after and overdue items", async () => {
      now = at("08:00");
      const r = await runTick();
      assert.deepEqual(r.errors, []);
      const warmups = tg.calls.filter((c) => c.method === "sendMessage" && /صبح بخیر/.test(c.params.text));
      assert.deepEqual(warmups.map((w) => w.params.chat_id).sort(), [ADMIN, SOCIAL, DESIGNER]);
      const social = warmups.find((w) => w.params.chat_id === SOCIAL)!;
      assert.match(social.params.text, /معرفی جشنواره/);
      assert.match(social.params.text, /موارد نیازمند پیگیری/);
      assert.match(social.params.text, /کار معوق/);
      const designer = warmups.find((w) => w.params.chat_id === DESIGNER)!;
      assert.match(designer.params.text, /پست فردا/, "tomorrow's content");
      assert.match(designer.params.text, /طراحی بنر/);
      assert.deepEqual(tg.buttons(social).map((b) => b.data), ["w:ack", "w:start", "tasks", "blocker", "tr"]);
      const unlinked = await db.query(`select 1 from notification_jobs where user_id = $1`, [unlinkedId]);
      assert.equal(unlinked.length, 0, "no job for members without Telegram");
    });

    test("a second tick does not send duplicates", async () => {
      tg.reset();
      now = at("08:01");
      await runTick();
      assert.equal(tg.calls.filter((c) => /صبح بخیر/.test(c.params.text ?? "")).length, 0);
    });

    test("acknowledgement is recorded; others get one reminder", async () => {
      await run(press(SOCIAL, "w:ack"));
      await run(press(DESIGNER, "w:start"));
      const [w] = await db.query<{ acknowledged_at: string | null; started_at: string | null }>(`select acknowledged_at, started_at from warmup_deliveries where user_id = $1`, [designerId]);
      assert.ok(w.acknowledged_at && w.started_at);
      tg.reset();
      now = at("09:01");
      await runTick();
      const reminders = tg.calls.filter((c) => /هنوز برنامه امروز را تأیید نکرده/.test(c.params.text ?? ""));
      assert.deepEqual(reminders.map((r) => r.params.chat_id), [ADMIN]);
      tg.reset();
      now = at("10:30");
      await runTick();
      assert.equal(tg.calls.filter((c) => /تأیید نکرده/.test(c.params.text ?? "")).length, 0, "reminder count is respected");
    });
  });

  describe("bot views and tasks", () => {
    test("today / tomorrow views show the member's own items", async () => {
      await run(press(DESIGNER, "today"));
      assert.match(tg.lastTo(DESIGNER).params.text, /طراحی بنر/);
      await run(press(DESIGNER, "tomorrow"));
      assert.match(tg.lastTo(DESIGNER).params.text, /پست فردا/);
      assert.match(tg.lastTo(DESIGNER).params.text, /نقش شما: تولید/);
    });

    test("member changes own task status with buttons", async () => {
      await run(press(DESIGNER, `ts:${packId(designerTask)}:p`));
      assert.equal((await getTask(db, designerTask))?.status, "in_progress");
      await run(press(DESIGNER, `tp:${packId(designerTask)}:50`));
      assert.equal((await getTask(db, designerTask))?.progress, 50);
    });

    test("a member cannot touch someone else's task by forging callback data", async () => {
      tg.reset();
      await run(press(DESIGNER, `ts:${packId(overdueTask)}:d`));
      assert.equal(tg.alerts().length, 1);
      assert.equal((await getTask(db, overdueTask))?.status, "todo");
    });

    test("reporting a blocker notifies the manager and blocks the task", async () => {
      await run(press(SOCIAL, "blocker"));
      await run(press(SOCIAL, `bt:${packId(overdueTask)}`));
      await run(press(SOCIAL, `bc:${packId(overdueTask)}:3`));
      await run(msg(SOCIAL, "سرور اینستاگرام قطع است"));
      const [b] = await listBlockers(db, { status: "open" });
      assert.equal(b.category, "technical");
      assert.equal(b.description, "سرور اینستاگرام قطع است");
      assert.equal((await getTask(db, overdueTask))?.status, "blocked");
      const job = await db.query(`select 1 from notification_jobs where kind = 'alert.blocker_reported' and user_id = $1`, [adminId]);
      assert.equal(job.length, 1);
    });

    test("time change request goes to the manager", async () => {
      await run(press(SOCIAL, `tr:${packId(overdueTask)}`));
      await run(msg(SOCIAL, "تا فردا ظهر نیاز دارم"));
      const jobs = await db.query(`select 1 from notification_jobs where kind = 'time_request' and user_id = $1`, [adminId]);
      assert.equal(jobs.length, 1);
    });
  });

  describe("publication tracking", () => {
    test("publisher records each platform separately; link is stored; unreported stays unreported", async () => {
      tg.reset();
      await run(press(SOCIAL, "pub"));
      const list = tg.lastTo(SOCIAL);
      assert.equal(tg.buttons(list).filter((b) => b.data.startsWith("pv:")).length, 2, "instagram and bale");
      const key = packId(todayContent) + packId(instagram);
      await run(press(SOCIAL, `ps:${key}:0`));
      await run(msg(SOCIAL, "https://instagram.com/p/abc"));
      const keyBale = packId(todayContent) + packId(bale);
      await run(press(SOCIAL, `ps:${keyBale}:1`));
      await run(press(SOCIAL, `pr:${keyBale}:0`));
      const s = await publicationSummary(db, DAY, DAY);
      const ig = s.find((x) => x.platform_id === instagram)!;
      const bl = s.find((x) => x.platform_id === bale)!;
      assert.deepEqual([ig.planned, ig.published, ig.unreported], [1, 1, 0]);
      assert.deepEqual([bl.planned, bl.not_published, bl.unreported], [1, 1, 0]);
      const eitaa = s.find((x) => x.platform === "ایتا")!;
      assert.equal(eitaa.planned, 0);
      const [r] = await db.query<{ post_url: string }>(`select post_url from publication_records where content_id = $1 and platform_id = $2`, [todayContent, instagram]);
      assert.equal(r.post_url, "https://instagram.com/p/abc");
    });

    test("a member who is not responsible cannot report", async () => {
      tg.reset();
      await run(press(DESIGNER, `ps:${packId(todayContent) + packId(instagram)}:0`));
      assert.equal(tg.alerts().length, 1);
    });

    test("off-calendar publication", async () => {
      await run(press(SOCIAL, "po"));
      await run(press(SOCIAL, `pp:${packId(instagram)}`));
      await run(msg(SOCIAL, "استوری فوری"));
      await run(press(SOCIAL, "pk"));
      const s = await publicationSummary(db, DAY, DAY);
      assert.equal(s.find((x) => x.platform_id === instagram)!.off_calendar, 1);
    });
  });

  describe("end-of-day check-out with conditional logic", () => {
    test("16:00 sends the first question; partial → task review → reason → help → text", async () => {
      tg.reset();
      now = at("16:00");
      const r = await runTick();
      assert.deepEqual(r.errors, []);
      const q1 = tg.to(DESIGNER).find((c) => /گزارش پایان روز/.test(c.params.text))!;
      assert.ok(q1, "check-out question sent");
      const opts = tg.buttons(q1).filter((b) => b.data.startsWith("rq:"));
      assert.equal(opts.length, 4);
      await run(press(DESIGNER, opts[1].data)); // partial
      const review = tg.lastTo(DESIGNER);
      assert.match(review.params.text, /طراحی بنر/);
      const done = tg.buttons(review).find((b) => b.data.startsWith("rt:") && b.data.endsWith(":d"))!;
      await run(press(DESIGNER, done.data));
      assert.equal((await getTask(db, designerTask))?.status, "completed");
      const next = tg.buttons(tg.lastTo(DESIGNER)).find((b) => b.data.endsWith(":next"))!;
      await run(press(DESIGNER, next.data));
      const reason = tg.lastTo(DESIGNER);
      assert.match(reason.params.text, /دلیل/);
      const other = tg.buttons(reason).find((b) => b.data.endsWith(":o"))!;
      await run(press(DESIGNER, other.data));
      await run(msg(DESIGNER, "قطعی برق"));
      const help = tg.lastTo(DESIGNER);
      assert.match(help.params.text, /کمک مدیر/);
      await run(press(DESIGNER, tg.buttons(help)[0].data)); // yes
      await run(msg(DESIGNER, "فایل لایه‌باز لازم دارم"));
      assert.match(tg.lastTo(DESIGNER).params.text, /ثبت شد/);
      const [rep] = await listReports(db, { date: DAY, userId: designerId });
      assert.equal(rep.status, "submitted");
      const ans = Object.fromEntries(rep.answers.map((a) => [a.key, a.value]));
      assert.equal(ans.overall, "partial");
      assert.deepEqual(ans.reason, { choice: "__other", other: "قطعی برق" });
      const helpJob = await db.query(`select 1 from notification_jobs where kind = 'report.help' and user_id = $1`, [adminId]);
      assert.equal(helpJob.length, 1);
    });

    test("'all done' skips straight to the help question", async () => {
      const q1 = tg.to(SOCIAL).reverse().find((c) => /گزارش پایان روز/.test(c.params.text))!;
      const opts = tg.buttons(q1).filter((b) => b.data.startsWith("rq:"));
      await run(press(SOCIAL, opts[0].data));
      assert.match(tg.lastTo(SOCIAL).params.text, /کمک مدیر/);
      await run(press(SOCIAL, tg.buttons(tg.lastTo(SOCIAL))[1].data)); // no → end
      const [rep] = await listReports(db, { date: DAY, userId: socialId });
      assert.equal(rep.status, "submitted");
      assert.deepEqual(rep.answers.map((a) => a.key), ["overall", "need_help"]);
    });

    test("an old button cannot re-answer a submitted report", async () => {
      tg.reset();
      const q1 = (await db.query<{ id: string }>(`select d.id from daily_reports d where d.user_id = $1`, [socialId]))[0];
      await run(press(SOCIAL, `rq:${packId(q1.id)}:1:2`));
      const ans = tg.calls.find((c) => c.method === "answerCallbackQuery")!;
      assert.match(ans.params.text, /قبلاً/);
      const [rep] = await listReports(db, { date: DAY, userId: socialId });
      assert.equal(rep.answers.find((a) => a.key === "overall")?.value, "all_done", "answer unchanged");
    });

    test("17:00 daily report reaches admins with reasons, help requests and missing reports", async () => {
      tg.reset();
      now = at("17:00");
      await runTick();
      const daily = tg.to(ADMIN).find((c) => /گزارش مدیریتی روزانه/.test(c.params.text))!;
      assert.ok(daily, "daily report sent");
      assert.match(daily.params.text, /قطعی برق/);
      assert.match(daily.params.text, /فایل لایه‌باز/);
      assert.match(daily.params.text, /گزارش ثبت نکرده‌اند:[\s\S]*مدیر/);
    });
  });

  describe("alerts", () => {
    test("overdue task alert fires once per round", async () => {
      const count = async () => (await db.query(`select 1 from notification_jobs where kind = 'alert.task_overdue'`)).length;
      const before = await count();
      assert.ok(before >= 1, "fired during earlier ticks");
      now = at("17:05");
      await runTick();
      assert.equal(await count(), before, "no duplicate in the same round");
    });

    test("tomorrow's content not ready alert goes to the producer", async () => {
      const jobs = await db.query<{ user_id: string }>(`select user_id from notification_jobs where kind = 'alert.content_tomorrow_not_ready'`);
      assert.ok(jobs.some((j) => j.user_id === designerId));
    });

    test("quiet hours hold back non-critical alerts", async () => {
      const t = await createTask(db, (parseTaskInput({ title: "ددلاین شبانه", assignee_id: designerId, deadline_date: DAY, deadline_time: "23:30" }, tehranInstant) as { ok: true; value: never }).value, adminId);
      now = at("21:00");
      await runTick();
      const soon = await db.query(`select 1 from notification_jobs where kind = 'alert.deadline_soon' and dedupe_key like $1`, [`%${t}%`]);
      assert.equal(soon.length, 0);
    });
  });

  describe("scheduling rules", () => {
    const NEXT = addDays(DAY, 1); // Monday

    test("a member's own warm-up time overrides the default", async () => {
      await db.query(`update users set warmup_time = '09:30' where id = $1`, [designerId]);
      now = at("08:00", NEXT);
      await runTick();
      const has = async (u: string) => (await db.query(`select 1 from notification_jobs where dedupe_key = $1`, [`daily_warmup:${u}:${NEXT}`])).length;
      assert.equal(await has(socialId), 1);
      assert.equal(await has(designerId), 0);
      now = at("09:30", NEXT);
      await runTick();
      assert.equal(await has(designerId), 1);
    });

    test("holidays and non-working days send nothing", async () => {
      const H = addDays(DAY, 2);
      await addHoliday(db, H, "تعطیل رسمی", adminId);
      now = at("08:10", H);
      await runTick();
      assert.equal((await db.query(`select 1 from notification_jobs where dedupe_key like $1`, [`daily_warmup:%:${H}`])).length, 0);
      const FRIDAY = "2026-12-11";
      now = at("08:10", FRIDAY);
      await runTick();
      assert.equal((await db.query(`select 1 from notification_jobs where dedupe_key like $1`, [`daily_warmup:%:${FRIDAY}`])).length, 0);
    });

    test("schedule time can be changed without code", async () => {
      const D = addDays(DAY, 3);
      await updateSchedule(db, "daily_warmup", { defaultTime: "07:15", days: null, reminderCount: 0, reminderIntervalMinutes: 60, catchUpMinutes: 120, activeFrom: null, activeUntil: null, isActive: true }, adminId);
      await db.query(`update users set warmup_time = null`);
      now = at("07:15", D);
      await runTick();
      assert.equal((await db.query(`select 1 from notification_jobs where dedupe_key like $1`, [`daily_warmup:%:${D}`])).length, 3);
    });

    test("midday check is off by default and works once enabled", async () => {
      const D = addDays(DAY, 3);
      now = at("12:00", D);
      await runTick();
      assert.equal((await db.query(`select 1 from notification_jobs where kind = 'schedule.midday_check'`)).length, 0);
      await setFeatureEnabled(db, "midday_check", true, adminId);
      tg.reset();
      now = at("12:01", D);
      await runTick();
      const q = tg.lastTo(DESIGNER);
      assert.match(q.params.text, /بررسی میان‌روز/);
      const blocked = tg.buttons(q).find((b) => b.text.includes("مانع"))!;
      await run(press(DESIGNER, blocked.data));
      await run(press(DESIGNER, tg.buttons(tg.lastTo(DESIGNER)).find((b) => b.data.endsWith(":s"))!.data));
      const open = await listBlockers(db, { status: "open", userId: designerId });
      assert.ok(open.some((b) => b.source === "midday"), "midday blocker reaches the manager");
    });
  });

  describe("feature flags and delivery safety", () => {
    test("a job for a feature switched off after queuing is skipped, not sent", async () => {
      const D = addDays(DAY, 4);
      now = at("16:00", D);
      await setFeatureEnabled(db, "daily_checkout", false, adminId);
      await db.query(`insert into notification_jobs (kind, user_id, feature_key, dedupe_key, run_at) values ('schedule.daily_checkout', $1, 'daily_checkout', 'manual-test', $2)`, [designerId, now.toISOString()]);
      await runTick();
      const [j] = await db.query<{ status: string; skip_reason: string }>(`select status, skip_reason from notification_jobs where dedupe_key = 'manual-test'`);
      assert.equal(j.status, "skipped");
      assert.match(j.skip_reason, /disabled/);
      await setFeatureEnabled(db, "daily_checkout", true, adminId);
    });

    test("a deactivated member gets nothing", async () => {
      await setMemberStatus(db, socialId, "inactive", adminId, "test");
      await db.query(`insert into notification_jobs (kind, user_id, dedupe_key, payload, run_at) values ('text', $1, 'inactive-test', '{"text":"x"}', $2)`, [socialId, now.toISOString()]);
      await runTick();
      const [j] = await db.query<{ status: string }>(`select status from notification_jobs where dedupe_key = 'inactive-test'`);
      assert.equal(j.status, "skipped");
      await setMemberStatus(db, socialId, "active", adminId);
    });

    test("transient Telegram errors are retried; 403 marks the member as blocked", async () => {
      await db.query(`insert into notification_jobs (kind, user_id, dedupe_key, payload, run_at) values ('text', $1, 'retry-test', '{"text":"retry-x"}', $2)`, [designerId, now.toISOString()]);
      tg.failNext = (m, p) => (m === "sendMessage" && p.text === "retry-x" ? new TelegramApiError("sendMessage", 500, "Internal") : null);
      await runTick();
      let [j] = await db.query<{ status: string; attempts: number }>(`select status, attempts from notification_jobs where dedupe_key = 'retry-test'`);
      assert.equal(j.status, "pending");
      now = new Date(now.getTime() + 2 * 60_000);
      await runTick();
      [j] = await db.query(`select status, attempts from notification_jobs where dedupe_key = 'retry-test'`);
      assert.equal(j.status, "sent");

      await db.query(`insert into notification_jobs (kind, user_id, dedupe_key, payload, run_at) values ('text', $1, 'block-test', '{"text":"block-x"}', $2)`, [designerId, now.toISOString()]);
      tg.failNext = (m, p) => (m === "sendMessage" && p.text === "block-x" ? new TelegramApiError("sendMessage", 403, "Forbidden: bot was blocked by the user") : null);
      await runTick();
      [j] = await db.query(`select status from notification_jobs where dedupe_key = 'block-test'`);
      assert.equal(j.status, "failed");
      const [t] = await db.query<{ is_blocked: boolean }>(`select is_blocked from telegram_accounts where user_id = $1`, [designerId]);
      assert.equal(t.is_blocked, true);
      await db.query(`update telegram_accounts set is_blocked = false where user_id = $1`, [designerId]);
    });

    test("pausing automation stops planned messages; resuming restores them", async () => {
      const D = addDays(DAY, 7);
      await setAutomationPaused(db, true, adminId);
      now = at("07:20", D);
      const r = await runTick();
      assert.equal(r.paused, true);
      assert.equal((await db.query(`select 1 from notification_jobs where dedupe_key like $1`, [`daily_warmup:%:${D}`])).length, 0);
      await setAutomationPaused(db, false, adminId);
      now = at("07:25", D);
      await runTick();
      assert.ok((await db.query(`select 1 from notification_jobs where dedupe_key like $1`, [`daily_warmup:%:${D}`])).length > 0);
    });
  });

  describe("admin bot tools", () => {
    test("broadcast with preview and confirmation creates one job per recipient", async () => {
      tg.reset();
      await run(press(ADMIN, "a_broadcast"));
      await run(press(ADMIN, "ab:all"));
      await run(msg(ADMIN, "جلسه فردا ساعت ۱۰"));
      assert.match(tg.lastTo(ADMIN).params.text, /پیش‌نمایش/);
      await run(press(ADMIN, "abc"));
      const jobs = await db.query(`select 1 from notification_jobs where kind = 'broadcast'`);
      assert.equal(jobs.length, 3);
    });

    test("members cannot use admin actions", async () => {
      tg.reset();
      await run(press(DESIGNER, "a_today"));
      assert.equal(tg.alerts().length, 1);
    });

    test("admin today and follow-up views", async () => {
      await run(press(ADMIN, "a_today"));
      assert.match(tg.lastTo(ADMIN).params.text, /وضعیت امروز/);
      await run(press(ADMIN, "a_followup"));
      assert.match(tg.lastTo(ADMIN).params.text, /موانع باز/);
    });
  });

  describe("content workflow and calendar", () => {
    test("completing a stage moves to the next and notifies its owner; approval is skipped while disabled", async () => {
      await db.query(`update content_items set stage = 'editing' where id = $1`, [todayContent]);
      await completeStage(db, todayContent, { userId: adminId, isAdmin: true });
      let c = await getContent(db, todayContent);
      assert.equal(c?.stage, "review");
      await completeStage(db, todayContent, { userId: adminId, isAdmin: true });
      c = await getContent(db, todayContent);
      assert.equal(c?.stage, "publication", "approval stage skipped");
    });

    test("a member cannot complete a stage owned by someone else", async () => {
      await assert.rejects(completeStage(db, tomorrowContent, { userId: socialId, isAdmin: false }), /مسئول این مرحله/);
      await completeStage(db, tomorrowContent, { userId: designerId, isAdmin: false });
      assert.equal((await getContent(db, tomorrowContent))?.stage, "script");
    });

    test("moving content on the calendar notifies the people involved", async () => {
      await moveContent(db, tomorrowContent, addDays(DAY, 5), adminId);
      const jobs = await db.query(`select 1 from notification_jobs where kind = 'alert.schedule_changed' and user_id = $1`, [designerId]);
      assert.equal(jobs.length, 1);
    });

    test("CSV import: preview, validation, duplicates, Jalali dates", async () => {
      const csv = "title,date,time,type,platforms,producer,priority\n"
        + "پست اول,1405/09/20,18:00,reel,instagram|bale,گرافیست,high\n"
        + "پست اول,1405/09/20,18:00,reel,instagram,,\n"
        + "معرفی جشنواره,2026-12-06,,,instagram,,\n"
        + "بد,1405/13/01,,,,,\n"
        + "پلتفرم ناشناخته,1405/09/21,,,tiktok,,\n";
      const p = await previewImport(db, csv);
      assert.deepEqual(p.counts, { new: 1, duplicate: 2, error: 2 });
      const { created } = await commitImport(db, csv, adminId);
      assert.equal(created, 1);
      const [row] = await db.query<{ publish_date: string; priority: string }>(`select publish_date::text, priority from content_items where title = 'پست اول'`);
      assert.deepEqual(row, { publish_date: "2026-12-11", priority: "high" });
      assert.equal((await commitImport(db, csv, adminId)).created, 0, "re-import creates nothing");
    });
  });

  describe("recurring tasks", () => {
    test("a weekly task creates one occurrence on matching days only", async () => {
      const r = parseTaskInput({ title: "گزارش هفتگی اینستاگرام", assignee_id: socialId, recurrence_freq: "weekly", recurrence_days: ["1"], deadline_time: "15:00" }, tehranInstant);
      assert.ok(r.ok);
      if (!r.ok) return;
      const id = await createTask(db, r.value, adminId);
      const MON = "2026-12-14";
      now = at("06:00", MON);
      await runTick();
      await runTick();
      const occ = await db.query<{ deadline: string }>(`select deadline from tasks where recurrence_parent_id = $1`, [id]);
      assert.equal(occ.length, 1);
      assert.equal(new Date(occ[0].deadline).toISOString(), at("15:00", MON).toISOString());
      now = at("06:00", "2026-12-15");
      await runTick();
      assert.equal((await db.query(`select 1 from tasks where recurrence_parent_id = $1`, [id])).length, 1);
    });
  });

  describe("media answers in report forms", () => {
    test("an image question stores only Telegram's file reference", async () => {
      const [{ id: tid }] = await db.query<{ id: string }>(
        `insert into report_templates (title, kind, feature_key) values ('فرم تصویر', 'custom', 'interactive_reporting') returning id`);
      await db.query(`insert into report_questions (template_id, key, sort_order, text, type) values ($1, 'shot', 1, 'تصویر کار را بفرست', 'image')`, [tid]);
      now = at("10:00", "2026-12-14");
      await run(press(DESIGNER, "report"));
      const btn = tg.buttons(tg.lastTo(DESIGNER)).find((b) => b.text.includes("فرم تصویر"))!;
      await run(press(DESIGNER, btn.data));
      await run(photo(DESIGNER));
      const [r] = await listReports(db, { date: "2026-12-14", userId: designerId, templateId: tid });
      assert.equal(r.status, "submitted");
      assert.equal((r.answers[0].value as { file_id: string }).file_id, "AgAD-big");
    });
  });
});
