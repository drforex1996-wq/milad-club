/** Phase 3 queue deliverers and the manager approval reminder planner. */
import { minutesOf, tehranNow } from "../dates";
import { env } from "../env";
import type { Db } from "../db-types";
import { approversFor, getVersion, pendingApprovals, reminderSettings } from "../repo/approval";
import { enqueue, enqueueText } from "../repo/notifications";
import type { Job, Outcome } from "../scheduler/worker";
import { TelegramApiError, type TelegramClient } from "../telegram/client";
import { packId } from "../telegram/ids";
import { sendApprovalCard } from "./bot";

async function linkedUser(db: Db, userId: string, feature: string | null): Promise<{ chatId: number } | { skip: string }> {
  const [u] = await db.query<{ status: string; deleted_at: string | null; chat_id: number | null; is_blocked: boolean | null }>(
    `select u.status, u.deleted_at, t.chat_id, t.is_blocked from users u left join telegram_accounts t on t.user_id = u.id and t.unlinked_at is null where u.id = $1`, [userId]);
  if (!u || u.deleted_at || u.status !== "active") return { skip: "member inactive" };
  if (!u.chat_id) return { skip: "not linked to telegram" };
  if (u.is_blocked) return { skip: "bot blocked by member" };
  if (feature) {
    const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for($1, $2) as on`, [feature, userId]);
    if (!on) return { skip: `feature ${feature} disabled` };
  }
  return { chatId: Number(u.chat_id) };
}

const MISSING_FILE = /message to copy not found|MESSAGE_ID_INVALID|message not found|wrong file|file reference/i;

/** Copies a distribution's files to one recipient (user or group) and asks for acknowledgement. */
export async function deliverMediaCopy(db: Db, tg: TelegramClient, job: Job): Promise<Outcome> {
  const recipientId = String(job.payload.recipient_id);
  const [r] = await db.query<{ id: string; user_id: string | null; group_id: string | null; distribution_id: string; status: string; sender_id: string; sender: string; content_title: string | null; group_chat: number | null; group_active: boolean | null }>(
    `select r.id, r.user_id, r.group_id, r.distribution_id, r.status, d.sender_id, s.full_name as sender, c.title as content_title, g.chat_id as group_chat, g.is_active as group_active
       from media_recipients r join media_distributions d on d.id = r.distribution_id join users s on s.id = d.sender_id
       left join content_items c on c.id = d.content_id left join telegram_groups g on g.id = r.group_id
      where r.id = $1`, [recipientId]);
  if (!r) return { status: "skipped", reason: "recipient removed" };
  if (r.status === "sent" || r.status === "acknowledged") return { status: "skipped", reason: "already sent" };
  let chatId: number;
  if (r.user_id) {
    const u = await linkedUser(db, r.user_id, job.feature_key);
    if ("skip" in u) {
      await db.query(`update media_recipients set status = 'failed', error = $2 where id = $1`, [r.id, u.skip]);
      return { status: "skipped", reason: u.skip };
    }
    chatId = u.chatId;
  } else {
    if (!r.group_active || !r.group_chat) return { status: "skipped", reason: "group not active" };
    chatId = Number(r.group_chat);
  }
  const media = await db.query<{ chat_id: number; message_id: number }>(
    `select m.chat_id, m.message_id from media_distribution_items i join media_references m on m.id = i.media_id where i.distribution_id = $1 order by m.message_id`, [r.distribution_id]);
  try {
    const sentIds: number[] = [];
    const bySource = new Map<number, number[]>();
    for (const m of media) bySource.set(Number(m.chat_id), [...(bySource.get(Number(m.chat_id)) ?? []), Number(m.message_id)]);
    for (const [from, ids] of bySource) {
      if (ids.length === 1) {
        const res = await tg.call<{ message_id: number }>("copyMessage", { chat_id: chatId, from_chat_id: from, message_id: ids[0] });
        if (res?.message_id) sentIds.push(res.message_id);
      } else {
        const res = await tg.call<{ message_id: number }[]>("copyMessages", { chat_id: chatId, from_chat_id: from, message_ids: ids });
        for (const x of res ?? []) sentIds.push(x.message_id);
      }
    }
    let ackId: number | null = null;
    if (r.user_id) {
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const res = await tg.call<{ message_id: number }>("sendMessage", {
        chat_id: chatId, parse_mode: "HTML",
        text: `📨 ${esc(r.sender)} این ${media.length > 1 ? `${media.length} فایل` : "فایل"} را برای شما فرستاد${r.content_title ? ` (محتوا: ${esc(r.content_title)})` : ""}.`,
        reply_markup: { inline_keyboard: [[{ text: "👁 مشاهده کردم", callback_data: `mk:${packId(r.id)}` }]] },
      });
      ackId = res?.message_id ?? null;
    }
    await db.query(`update media_recipients set status = 'sent', sent_at = now(), sent_message_ids = $2::bigint[], error = null where id = $1`, [r.id, `{${sentIds.join(",")}}`]);
    return { status: "sent", messageId: ackId ?? sentIds[0] ?? null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const missing = err instanceof TelegramApiError && err.errorCode === 400 && MISSING_FILE.test(err.description);
    await db.query(`update media_recipients set status = $2, error = $3 where id = $1`, [r.id, missing || job.attempts >= job.max_attempts ? "failed" : "retrying", message.slice(0, 500)]);
    if (missing) {
      await enqueueText(db, r.sender_id, "⚠️ یکی از فایل‌هایی که فرستاده بودی دیگر در تلگرام در دسترس نیست و برای همه گیرندگان ارسال نشد. لطفاً فایل را دوباره در ربات بفرست.",
        `media_missing:${r.distribution_id}`, { kind: "media.missing" });
    }
    throw err;
  }
}

/** Sends an approval card (with the version's media) to one approver. */
export async function deliverApprovalRequest(db: Db, tg: TelegramClient, job: Job): Promise<Outcome> {
  const u = await linkedUser(db, job.user_id!, job.feature_key);
  if ("skip" in u) return { status: "skipped", reason: u.skip };
  const v = await getVersion(db, String(job.payload.version_id));
  if (!v || !v.latest || v.request_status !== "open") return { status: "skipped", reason: "version no longer awaiting decision" };
  const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for('quality_scoring', $1) as on`, [job.user_id]);
  const id = await sendApprovalCard(tg, u.chatId, v, on);
  return { status: "sent", messageId: id };
}

/** Digest reminder for an approver: composed at send time from what is still pending. */
export async function deliverApprovalReminder(db: Db, tg: TelegramClient, job: Job, now: Date): Promise<Outcome> {
  const u = await linkedUser(db, job.user_id!, job.feature_key);
  if ("skip" in u) return { status: "skipped", reason: u.skip };
  const items = await pendingApprovals(db, job.user_id!, tehranNow(now).date);
  if (!items.length) return { status: "skipped", reason: "nothing pending" };
  const today = items.filter((i) => i.urgent).length;
  const panel = env.appUrl;
  const res = await tg.call<{ message_id: number }>("sendMessage", {
    chat_id: u.chatId, parse_mode: "HTML",
    text: `⚠️ <b>یادآوری مدیریتی</b>\n\n${items.length} محتوا آماده انتشار هستند، اما هنوز تأیید نهایی دریافت نکرده‌اند.${today ? `\n🔥 ${today} مورد برای امروز یا فردا است.` : ""}`,
    reply_markup: { inline_keyboard: [
      [{ text: "بررسی محتواها", callback_data: "a_approval" }, { text: "مشاهده موارد فوری", callback_data: "au" }],
      [{ text: "یادآوری مجدد", callback_data: "ar" }, ...(panel ? [{ text: "مشاهده پنل", url: `${panel}/approvals` }] : [])],
    ] },
  });
  return { status: "sent", messageId: res?.message_id ?? null };
}

/**
 * Manager reminders (spec 18): first reminder after a delay, then at an
 * interval, up to a maximum, only inside allowed hours; escalation to the
 * other admins after a longer wait. A decision closes the request, which
 * stops its reminders.
 */
export async function planApprovalReminders(db: Db, now: Date): Promise<number> {
  const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for('manager_approval_reminders', null) as on`);
  if (!on) return 0;
  const s = await reminderSettings(db);
  const { minutes, date } = tehranNow(now);
  if (minutes < minutesOf(s.window_start) || minutes >= minutesOf(s.window_end)) return 0;
  const open = await db.query<{ id: string; content_id: string; title: string; requested_at: string; snoozed_until: string | null; reminders_sent: number; last_reminded_at: string | null; escalated_at: string | null }>(
    `select r.id, r.content_id, c.title, r.requested_at, r.snoozed_until, r.reminders_sent, r.last_reminded_at, r.escalated_at
       from approval_requests r join content_items c on c.id = r.content_id where r.status = 'open' and c.status = 'active' and c.deleted_at is null`);
  const t = now.getTime();
  const due = new Map<string, string[]>();
  let created = 0;
  for (const r of open) {
    const requested = new Date(r.requested_at).getTime();
    if (t - requested > s.stop_after_hours * 3600_000) continue;
    const start = Math.max(requested + s.first_after_minutes * 60_000, r.snoozed_until ? new Date(r.snoozed_until).getTime() : 0);
    const intervalOk = !r.last_reminded_at || new Date(r.last_reminded_at).getTime() + s.interval_minutes * 60_000 <= t;
    if (r.reminders_sent < s.max_count && t >= start && intervalOk && (!r.snoozed_until || new Date(r.snoozed_until).getTime() <= t)) {
      for (const a of await approversFor(db, r.content_id)) due.set(a, [...(due.get(a) ?? []), r.id]);
    }
    if (!r.escalated_at && t >= requested + s.escalate_after_minutes * 60_000) {
      const approvers = await approversFor(db, r.content_id);
      const others = (await db.query<{ id: string }>(`select id from users where role = 'ADMIN' and status = 'active' and deleted_at is null`)).map((x) => x.id).filter((x) => !approvers.includes(x));
      for (const o of others) {
        if (await enqueueText(db, o, `⏫ <b>ارجاع تأیید</b>\nمحتوای «${r.title.replace(/</g, "&lt;")}» بیش از ${Math.round(s.escalate_after_minutes / 60)} ساعت منتظر تأیید است.`,
          `approval_escalation:${r.id}:${o}`, { kind: "approval.escalation", featureKey: "manager_approval_reminders", runAt: now })) created++;
      }
      await db.query(`update approval_requests set escalated_at = $2::timestamptz where id = $1`, [r.id, now.toISOString()]);
    }
  }
  for (const [approver, ids] of due) {
    const [{ on: feat }] = await db.query<{ on: boolean }>(`select feature_enabled_for('manager_approval_reminders', $1) as on`, [approver]);
    if (!feat) continue;
    if (await enqueue(db, { kind: "approval.reminder", userId: approver, featureKey: "manager_approval_reminders", dedupeKey: `approval_reminder:${approver}:${date}:${minutes}`, payload: { requests: ids }, runAt: now })) created++;
  }
  const all = [...new Set([...due.values()].flat())];
  if (all.length) await db.query(`update approval_requests set reminders_sent = reminders_sent + 1, last_reminded_at = $2::timestamptz where id = any($1::uuid[])`, [`{${all.join(",")}}`, now.toISOString()]);
  return created;
}
