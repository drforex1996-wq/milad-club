/**
 * Worker: sends due jobs. Before sending, every job is re-validated:
 * member active and linked, bot not blocked, feature still enabled. The
 * message body for scheduled kinds is built at send time from current data.
 */
import { tehranNow } from "../dates";
import type { Db } from "../db-types";
import { describeAnswer } from "../reports/engine";
import { isAutomationPaused, renderTemplate } from "../repo/notifications";
import { currentQuestion, ensureReport, getReport, templatesForMember } from "../repo/reports";
import { TelegramApiError, type TelegramClient } from "../telegram/client";
import type { Ctx } from "../telegram/context";
import { presentQuestion } from "../telegram/handlers/reports";
import { packId } from "../telegram/ids";
import type { InlineKeyboard } from "../telegram/types";
import { adminTodayView, warmupView, type View } from "../telegram/views";

export interface Job {
  id: string; kind: string; user_id: string | null; chat_id: number | null; feature_key: string | null;
  payload: Record<string, unknown>; run_at: string; attempts: number; max_attempts: number; created_at: string;
}

export type Outcome =
  | { status: "sent"; messageId: number | null }
  | { status: "skipped"; reason: string };

const AUTOMATED = /^(schedule|reminder|alert|report\.custom)/;

/** Composers for job kinds added by later phases. */
const COMPOSERS: Record<string, (db: Db, job: Job, now: Date) => Promise<View | { skip: string }>> = {};
export function registerComposer(kind: string, fn: (db: Db, job: Job, now: Date) => Promise<View | { skip: string }>) {
  COMPOSERS[kind] = fn;
}

/** Deliverers own the whole send (e.g. copying media). They may throw TelegramApiError like deliver(). */
export type Deliverer = (db: Db, tg: TelegramClient, job: Job, now: Date) => Promise<Outcome>;
const DELIVERERS: Record<string, Deliverer> = {};
export function registerDeliverer(kind: string, fn: Deliverer) {
  DELIVERERS[kind] = fn;
}

export async function runWorker(db: Db, tg: TelegramClient, now: Date, limit = 25, opts: { sleepMs?: number } = {}): Promise<{ sent: number; skipped: number; failed: number; retried: number }> {
  const jobs = await db.query<Job>(`select * from claim_notification_jobs($1::timestamptz, $2)`, [now.toISOString(), limit]);
  const paused = jobs.some((j) => AUTOMATED.test(j.kind)) ? await isAutomationPaused(db) : false;
  const stats = { sent: 0, skipped: 0, failed: 0, retried: 0 };
  for (const job of jobs) {
    if (paused && AUTOMATED.test(job.kind)) {
      const ageMin = (now.getTime() - new Date(job.created_at).getTime()) / 60000;
      if (ageMin > 180) await finish(db, job.id, { status: "skipped", reason: "automation paused" });
      else await db.query(`update notification_jobs set status = 'pending', run_at = $2::timestamptz + interval '5 minutes', attempts = attempts - 1 where id = $1`, [job.id, now.toISOString()]);
      continue;
    }
    try {
      const custom = DELIVERERS[job.kind];
      const outcome = custom ? await custom(db, tg, job, now) : await deliver(db, tg, job, now);
      await finish(db, job.id, outcome);
      stats[outcome.status === "sent" ? "sent" : "skipped"]++;
    } catch (err) {
      const r = await fail(db, job, err, now);
      stats[r]++;
    }
    // Stay well under Telegram's ~30 messages/second limit.
    if (opts.sleepMs !== 0) await new Promise((r) => setTimeout(r, opts.sleepMs ?? 40));
  }
  return stats;
}

async function finish(db: Db, id: string, o: Outcome) {
  if (o.status === "sent") {
    await db.query(`update notification_jobs set status = 'sent', sent_at = now(), telegram_message_id = $2, last_error = null where id = $1`, [id, o.messageId]);
  } else {
    await db.query(`update notification_jobs set status = 'skipped', skip_reason = $2 where id = $1`, [id, o.reason]);
  }
}

async function fail(db: Db, job: Job, err: unknown, now: Date): Promise<"failed" | "retried"> {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  if (err instanceof TelegramApiError && err.isBlocked) {
    if (job.user_id) await db.query(`update telegram_accounts set is_blocked = true, blocked_at = now() where user_id = $1 and unlinked_at is null`, [job.user_id]);
    await db.query(`update notification_jobs set status = 'failed', last_error = $2 where id = $1`, [job.id, `blocked: ${message}`]);
    return "failed";
  }
  const permanent = err instanceof TelegramApiError && err.errorCode === 400;
  if (!permanent && job.attempts < job.max_attempts) {
    const waitSec = err instanceof TelegramApiError && err.retryAfter ? err.retryAfter : Math.min(60 * 2 ** (job.attempts - 1), 3600);
    await db.query(`update notification_jobs set status = 'pending', run_at = $3::timestamptz + make_interval(secs => $4::int), last_error = $2 where id = $1`,
      [job.id, message, now.toISOString(), waitSec]);
    return "retried";
  }
  await db.query(`update notification_jobs set status = 'failed', last_error = $2 where id = $1`, [job.id, message]);
  return "failed";
}

interface Recipient { userId: string; fullName: string; role: "ADMIN" | "TEAM_MEMBER"; chatId: number }

async function recipient(db: Db, job: Job): Promise<Recipient | { skip: string }> {
  if (!job.user_id) return { skip: "no recipient" };
  const [u] = await db.query<{ id: string; full_name: string; role: "ADMIN" | "TEAM_MEMBER"; status: string; deleted_at: string | null; chat_id: number | null; is_blocked: boolean | null }>(
    `select u.id, u.full_name, u.role, u.status, u.deleted_at, t.chat_id, t.is_blocked
       from users u left join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null where u.id = $1`, [job.user_id]);
  if (!u || u.deleted_at || u.status !== "active") return { skip: "member inactive" };
  if (!u.chat_id) return { skip: "not linked to telegram" };
  if (u.is_blocked) return { skip: "bot blocked by member" };
  return { userId: u.id, fullName: u.full_name, role: u.role, chatId: Number(job.chat_id ?? u.chat_id) };
}

async function sendView(tg: TelegramClient, chatId: number, view: { text: string; keyboard?: InlineKeyboard }): Promise<number | null> {
  const r = await tg.call<{ message_id: number }>("sendMessage", {
    chat_id: chatId, text: view.text, parse_mode: "HTML", link_preview_options: { is_disabled: true },
    ...(view.keyboard && view.keyboard.inline_keyboard.length ? { reply_markup: view.keyboard } : {}),
  });
  return r?.message_id ?? null;
}

export async function deliver(db: Db, tg: TelegramClient, job: Job, now: Date): Promise<Outcome> {
  const to = await recipient(db, job);
  if ("skip" in to) return { status: "skipped", reason: to.skip };
  if (job.feature_key) {
    const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for($1, $2) as on`, [job.feature_key, to.userId]);
    if (!on) return { status: "skipped", reason: `feature ${job.feature_key} disabled` };
  }
  const date = String(job.payload.date ?? tehranNow(now).date);
  const p = job.payload;

  switch (job.kind) {
    case "schedule.daily_warmup": {
      const [{ applies }] = await db.query<{ applies: boolean }>(`select member_schedule_applies('daily_warmup', $1, $2::date) as applies`, [to.userId, date]);
      if (!applies) return { status: "skipped", reason: "schedule no longer applies" };
      const exists = await db.query(`select 1 from warmup_deliveries where user_id = $1 and warmup_date = $2::date`, [to.userId, date]);
      if (exists.length) return { status: "skipped", reason: "already delivered" };
      const view = await warmupView(db, to.userId, now);
      const messageId = await sendView(tg, to.chatId, view);
      await db.query(`insert into warmup_deliveries (user_id, warmup_date, telegram_message_id, sent_at) values ($1, $2::date, $3, $4::timestamptz) on conflict do nothing`, [to.userId, date, messageId, now.toISOString()]);
      return { status: "sent", messageId };
    }
    case "schedule.daily_checkout":
    case "schedule.midday_check":
    case "report.custom": {
      const kind = job.kind === "schedule.daily_checkout" ? "checkout" : job.kind === "schedule.midday_check" ? "midday" : "custom";
      const templates = (await templatesForMember(db, to.userId, date, kind)).filter((t) => kind !== "custom" || t.id === p.template_id);
      if (!templates.length) return { status: "skipped", reason: "no applicable report form" };
      const report = await ensureReport(db, templates[0].id, to.userId, date, now);
      if (report.status === "submitted") return { status: "skipped", reason: "already submitted" };
      const q = await currentQuestion(db, report.id);
      if (!q) return { status: "skipped", reason: "form has no questions" };
      const introKey = kind === "checkout" ? "checkout.intro" : kind === "midday" ? "midday.intro" : "report.custom_intro";
      const intro = await renderTemplate(db, introKey, { name: to.fullName, title: report.title, description: report.description ?? "" });
      const sent: { id: number | null } = { id: null };
      const ctx = memberCtx(db, tg, to, now, sent);
      await presentQuestion(ctx, (await getReport(db, report.id))!, q, { intro, edit: false });
      return { status: "sent", messageId: sent.id };
    }
    case "reminder.warmup": {
      const [w] = await db.query<{ acknowledged_at: string | null }>(`select acknowledged_at from warmup_deliveries where user_id = $1 and warmup_date = $2::date`, [to.userId, date]);
      if (!w || w.acknowledged_at) return { status: "skipped", reason: "already acknowledged" };
      const text = await renderTemplate(db, "warmup.reminder", { name: to.fullName });
      return { status: "sent", messageId: await sendView(tg, to.chatId, { text, keyboard: { inline_keyboard: [[{ text: "✅ برنامه را مشاهده کردم", callback_data: "w:ack" }, { text: "📅 برنامه امروز", callback_data: "today" }]] } }) };
    }
    case "reminder.report": {
      const report = await getReport(db, String(p.report_id));
      if (!report || report.status === "submitted" || report.status === "expired") return { status: "skipped", reason: "report closed" };
      const text = await renderTemplate(db, "report.reminder", { name: to.fullName, title: report.title });
      return { status: "sent", messageId: await sendView(tg, to.chatId, { text, keyboard: { inline_keyboard: [[{ text: "📝 ثبت گزارش", callback_data: `rs:${packId(report.id)}` }]] } }) };
    }
    case "schedule.daily_admin_report": {
      const view = await adminDailyReport(db, now);
      return { status: "sent", messageId: await sendView(tg, to.chatId, view) };
    }
    default: {
      const composer = COMPOSERS[job.kind];
      if (composer) {
        const r = await composer(db, job, now);
        if ("skip" in r) return { status: "skipped", reason: r.skip };
        return { status: "sent", messageId: await sendView(tg, to.chatId, r) };
      }
      if (typeof p.text !== "string") return { status: "skipped", reason: `unknown job kind ${job.kind}` };
      const keyboard = (p.buttons as InlineKeyboard | undefined) ?? undefined;
      return { status: "sent", messageId: await sendView(tg, to.chatId, { text: p.text, keyboard }) };
    }
  }
}

/** A handler context for a member outside a webhook (scheduled sends). */
function memberCtx(db: Db, tg: TelegramClient, to: Recipient, now: Date, sent: { id: number | null }): Ctx {
  const trackingTg: TelegramClient = {
    async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
      const r = await tg.call<T>(method, params);
      if (method === "sendMessage") sent.id = (r as { message_id?: number } | undefined)?.message_id ?? null;
      return r;
    },
  };
  return {
    db, tg: trackingTg, member: { userId: to.userId, fullName: to.fullName, role: to.role, status: "active" },
    enabled: new Set(), chatId: to.chatId, now, panelUrl: null, answered: true, getProfile: async () => null,
  };
}

/** 17:00 management summary: today's status plus who did not report. */
export async function adminDailyReport(db: Db, now: Date): Promise<View> {
  const { date } = tehranNow(now);
  const base = await adminTodayView(db, now);
  const missing = await db.query<{ full_name: string }>(
    `select u.full_name from daily_reports d join users u on u.id = d.user_id join report_templates t on t.id = d.template_id
      where d.report_date = $1::date and t.kind = 'checkout' and d.status <> 'submitted' order by u.full_name`, [date]);
  const help = await db.query<{ full_name: string; text: unknown }>(
    `select u.full_name, r2.value as text
       from daily_reports d join users u on u.id = d.user_id join report_templates t on t.id = d.template_id and t.kind = 'checkout'
       join report_responses r on r.report_id = d.id join report_questions q on q.id = r.question_id and q.key = 'need_help'
       left join report_responses r2 on r2.report_id = d.id and r2.question_id = (select id from report_questions where template_id = t.id and key = 'help_text')
      where d.report_date = $1::date and r.value = '"yes"'::jsonb`, [date]);
  const reasons = await db.query<{ value: unknown; n: number; options: unknown; text: string; type: string; key: string; allow_other: boolean }>(
    `select r.value, count(*)::int as n, q.options, q.text, q.type, q.key, q.allow_other
       from daily_reports d join report_templates t on t.id = d.template_id and t.kind = 'checkout'
       join report_responses r on r.report_id = d.id join report_questions q on q.id = r.question_id and q.key = 'reason'
      where d.report_date = $1::date group by r.value, q.options, q.text, q.type, q.key, q.allow_other order by n desc`, [date]);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const lines = [base.text.replace("📊 <b>وضعیت امروز</b>", "📊 <b>گزارش مدیریتی روزانه</b>")];
  if (reasons.length) {
    lines.push("", "<b>دلایل انجام نشدن کارها:</b>", ...reasons.map((r) => `• ${esc(describeAnswer({ id: "", key: r.key, sort_order: 0, text: r.text, type: r.type as never, required: false, options: r.options as never, rules: [], allow_other: r.allow_other }, r.value))} (${r.n})`));
  }
  if (help.length) lines.push("", "<b>🙋 درخواست کمک:</b>", ...help.map((h) => `• ${esc(h.full_name)}: ${esc(String(h.text ?? ""))}`));
  if (missing.length) lines.push("", "<b>گزارش ثبت نکرده‌اند:</b>", missing.map((m) => esc(m.full_name)).join("، "));
  return { text: lines.join("\n").slice(0, 4000), keyboard: { inline_keyboard: [[{ text: "⚠️ موارد نیازمند پیگیری", callback_data: "a_followup" }]] } };
}

