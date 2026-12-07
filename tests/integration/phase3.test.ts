import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import "../../src/lib/phases";
import { parseContentInput } from "../../src/lib/calendar/validation";
import { addDays, tehranInstant } from "../../src/lib/dates";
import type { Db } from "../../src/lib/db-types";
import { parseMemberInput } from "../../src/lib/members/validation";
import { approvalStats, decide, getVersion, submitVersion } from "../../src/lib/repo/approval";
import { createBotStore } from "../../src/lib/repo/bot-store";
import { completeStage, createContent, getContent } from "../../src/lib/repo/content";
import { setFeatureEnabled } from "../../src/lib/repo/features";
import { createMember } from "../../src/lib/repo/members";
import { contributorsOf, memberQuality, scoreContent, scoresOf, weightedScore } from "../../src/lib/repo/quality";
import { tick } from "../../src/lib/scheduler/tick";
import { handleUpdate, type BotDeps } from "../../src/lib/telegram/bot";
import { TelegramApiError, type TelegramClient } from "../../src/lib/telegram/client";
import { packId } from "../../src/lib/telegram/ids";
import type { TgUpdate } from "../../src/lib/telegram/types";
import { freshDatabase, pgAvailable } from "../support/psql-db";

const skip = !pgAvailable() && "PostgreSQL not reachable";
const DAY = "2026-12-06";
const at = (t: string, d = DAY) => tehranInstant(d, t);

class FakeTelegram implements TelegramClient {
  calls: { method: string; params: Record<string, any> }[] = [];
  failOn: ((method: string, params: Record<string, any>) => Error | null) | null = null;
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const err = this.failOn?.(method, params as Record<string, any>);
    if (err) throw err;
    this.calls.push({ method, params: params as Record<string, any> });
    if (method === "copyMessages") return (params.message_ids as number[]).map((_, i) => ({ message_id: 9000 + this.calls.length * 10 + i })) as T;
    return { message_id: 5000 + this.calls.length } as T;
  }
  to(chatId: number, method?: string) { return this.calls.filter((c) => c.params.chat_id === chatId && (!method || c.method === method)); }
  last(chatId: number) { const l = this.to(chatId).filter((c) => c.method === "sendMessage" || c.method === "editMessageText"); return l[l.length - 1]; }
  buttons(call?: { params: Record<string, any> }): { text: string; data: string }[] { return (call?.params.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => ({ text: b.text as string, data: (b.callback_data ?? b.url) as string })); }
  alerts() { return this.calls.filter((c) => c.method === "answerCallbackQuery" && c.params.show_alert); }
  reset() { this.calls = []; }
}

let seq = 90_000;
const user = (id: number) => ({ id, is_bot: false, first_name: "T" });
const photo = (from: number, group?: string): TgUpdate => ({ update_id: ++seq, message: { message_id: seq, from: user(from), chat: { id: from, type: "private" }, date: 0, media_group_id: group,
  photo: [{ file_id: `small-${seq}`, file_unique_id: `s${seq}` }, { file_id: `big-${seq}`, file_unique_id: `b${seq}`, file_size: 2048 }] } });
const text = (from: number, t: string): TgUpdate => ({ update_id: ++seq, message: { message_id: seq, from: user(from), chat: { id: from, type: "private" }, date: 0, text: t } });
const press = (from: number, data: string): TgUpdate => ({ update_id: ++seq, callback_query: { id: `c${seq}`, from: user(from), data, message: { message_id: 3, chat: { id: from, type: "private" }, date: 0 } } });

describe("phase 3 integration", { skip }, () => {
  let db: Db;
  const tg = new FakeTelegram();
  let now = at("09:00");
  let deps: BotDeps;
  let adminId: string, admin2Id: string, designerId: string, socialId: string, contentId: string;
  const ADMIN = 1, ADMIN2 = 2, DESIGNER = 3, SOCIAL = 4;
  const run = (u: TgUpdate) => handleUpdate(u, deps);
  const runTick = () => tick(db, tg, now, { sleepMs: 0 });
  const btn = (chat: number, part: string) => tg.buttons(tg.last(chat)).find((b) => b.text.includes(part) || b.data === part);

  before(async () => {
    process.env.APP_URL = "https://panel.test";
    db = freshDatabase("mc_it_phase3");
    deps = { store: createBotStore(db), db, tg, panelUrl: "https://panel.test", now: () => now, phase: 3 };
    const m = (o: Record<string, string | string[]>) => { const r = parseMemberInput({ work_days: ["6", "0", "1", "2", "3", "4"], ...o }); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.value; };
    adminId = await createMember(db, m({ full_name: "مدیر", role: "ADMIN", email: "a@t.t" }), null);
    admin2Id = await createMember(db, m({ full_name: "مدیر دوم", role: "ADMIN", email: "b@t.t" }), null);
    designerId = await createMember(db, m({ full_name: "گرافیست", can_send_media: "on", manager_id: adminId }), adminId);
    socialId = await createMember(db, m({ full_name: "سوشال" }), adminId);
    for (const [u, t] of [[adminId, ADMIN], [admin2Id, ADMIN2], [designerId, DESIGNER], [socialId, SOCIAL]] as const) {
      await db.query(`insert into telegram_accounts (user_id, telegram_user_id, chat_id) values ($1, $2, $2)`, [u, t]);
    }
    await db.query(`update system_settings set value = $1::jsonb where key = 'approval_admin_ids'`, [JSON.stringify([adminId])]);
    for (const f of ["content_approval", "smart_media_distribution", "quality_scoring", "manager_approval_reminders"]) await setFeatureEnabled(db, f, true, adminId);
    // Daily schedules and alerts are covered in phase 2; keep this run focused.
    for (const f of ["daily_warmup", "daily_checkout", "delay_alerts", "publication_tracking"]) await setFeatureEnabled(db, f, false, adminId);
    const [{ id: ig }] = await db.query<{ id: string }>(`select id from platforms where key = 'instagram'`);
    const c = parseContentInput({ title: "معرفی جشنواره", publish_date: addDays(DAY, 1), platform_ids: [ig], producer_id: designerId, publisher_id: socialId }, tehranInstant);
    if (!c.ok) throw new Error("content");
    contentId = await createContent(db, c.value, adminId);
    await db.query(`update content_items set stage = 'editing' where id = $1`, [contentId]);
  });

  describe("smart media distribution", () => {
    test("an album becomes one draft with one prompt; only file references are stored", async () => {
      await run(photo(DESIGNER, "album1"));
      await run(photo(DESIGNER, "album1"));
      const prompts = tg.to(DESIGNER, "sendMessage").filter((c) => /فایل دریافت شد/.test(c.params.text));
      assert.equal(prompts.length, 1);
      const refs = await db.query<{ file_id: string; media_group_id: string }>(`select file_id, media_group_id from media_references where sender_id = $1`, [designerId]);
      assert.equal(refs.length, 2);
      assert.ok(refs.every((r) => r.file_id.startsWith("big-") && r.media_group_id === "album1"), "largest photo size, Telegram id only");
      assert.equal(tg.calls.filter((c) => c.method === "getFile").length, 0, "nothing is downloaded");
    });

    test("without bulk permission the sender cannot reach everyone, even with forged data", async () => {
      const [d] = await db.query<{ id: string }>(`select id from media_distributions where sender_id = $1 and status = 'draft'`, [designerId]);
      await run(press(DESIGNER, `md:${packId(d.id)}:d`));
      assert.ok(!btn(DESIGNER, "همه اعضای فعال"), "option hidden");
      tg.reset();
      await run(press(DESIGNER, `mt:${packId(d.id)}:all`));
      assert.equal(tg.alerts().length, 1);
    });

    test("selected people → preview → confirm → copyMessages from the sender's chat → acknowledgement", async () => {
      const [d] = await db.query<{ id: string }>(`select id from media_distributions where sender_id = $1 and status = 'draft'`, [designerId]);
      const p = packId(d.id);
      await run(press(DESIGNER, `mt:${p}:sel`));
      await run(press(DESIGNER, `mu:${p}:${packId(socialId)}`));
      await run(press(DESIGNER, `ms:${p}`));
      assert.match(tg.last(DESIGNER).params.text, /پیش‌نمایش ارسال[\s\S]*سوشال/);
      await run(press(DESIGNER, `mo:${p}`));
      tg.reset();
      await runTick();
      const copy = tg.to(SOCIAL, "copyMessages")[0];
      assert.equal(copy.params.from_chat_id, DESIGNER);
      assert.equal(copy.params.message_ids.length, 2);
      const ack = tg.to(SOCIAL, "sendMessage")[0];
      assert.match(ack.params.text, /گرافیست/);
      const [r] = await db.query<{ status: string; id: string }>(`select id, status from media_recipients where user_id = $1`, [socialId]);
      assert.equal(r.status, "sent", "sent means accepted by Telegram, not seen");
      await run(press(SOCIAL, tg.buttons(ack)[0].data));
      const [r2] = await db.query<{ status: string }>(`select status from media_recipients where id = $1`, [r.id]);
      assert.equal(r2.status, "acknowledged");
    });

    test("a file Telegram no longer has fails cleanly and asks the sender to resend", async () => {
      await run(photo(DESIGNER));
      const [d] = await db.query<{ id: string }>(`select id from media_distributions where sender_id = $1 and status = 'draft'`, [designerId]);
      await run(press(DESIGNER, `mt:${packId(d.id)}:mgr`));
      await run(press(DESIGNER, `mo:${packId(d.id)}`));
      tg.failOn = (m) => (m === "copyMessage" ? new TelegramApiError("copyMessage", 400, "Bad Request: message to copy not found") : null);
      await runTick();
      tg.failOn = null;
      const [r] = await db.query<{ status: string }>(`select status from media_recipients where user_id = $1 and distribution_id = $2`, [adminId, d.id]);
      assert.equal(r.status, "failed");
      const notice = await db.query(`select 1 from notification_jobs where kind = 'media.missing' and user_id = $1`, [designerId]);
      assert.equal(notice.length, 1);
    });
  });

  describe("content approval with versions", () => {
    let v1: string, v2: string;

    test("producer submits version 1 from the bot; approver gets the media and the card", async () => {
      tg.reset();
      await run(photo(DESIGNER));
      const [d] = await db.query<{ id: string }>(`select id from media_distributions where sender_id = $1 and status = 'draft'`, [designerId]);
      const p = packId(d.id);
      await run(press(DESIGNER, `md:${p}:l`));
      await run(press(DESIGNER, `mc:${p}:${packId(contentId)}`));
      await run(press(DESIGNER, `md:${p}:a`));
      await run(text(DESIGNER, "نسخه اول با فونت جدید"));
      assert.match(tg.last(DESIGNER).params.text, /نسخه 1/);
      [{ id: v1 }] = await db.query<{ id: string }>(`select id from content_versions where content_id = $1 and version_no = 1`, [contentId]);
      const c = await getContent(db, contentId);
      assert.equal(c?.approval_status, "pending");
      assert.equal(c?.stage, "approval", "moved to the approval stage");
      await runTick();
      assert.equal(tg.to(ADMIN, "copyMessage").length, 1, "media copied to the approver");
      const card = tg.to(ADMIN, "sendMessage").find((x) => /آماده بررسی/.test(x.params.text))!;
      assert.match(card.params.text, /نسخه: 1/);
      assert.match(card.params.text, /فونت جدید/);
      assert.deepEqual(tg.buttons(card).map((b) => b.text), ["✅ تأیید نهایی انتشار", "✏️ درخواست اصلاح", "❌ رد محتوا", "⭐ امتیازدهی", "⏳ بعداً بررسی می‌کنم", "💬 ثبت نظر"]);
      assert.equal(tg.to(ADMIN2, "sendMessage").length, 0, "only configured approvers");
    });

    test("members cannot decide", async () => {
      tg.reset();
      await run(press(SOCIAL, `ad:${packId(v1)}:a`));
      assert.equal(tg.alerts().length, 1);
      assert.equal((await getVersion(db, v1))?.status, "submitted");
    });

    test("change request with a comment reaches the producer", async () => {
      await run(press(ADMIN, `ad:${packId(v1)}:c`));
      await run(text(ADMIN, "لوگو را بزرگ‌تر کنید"));
      assert.equal((await getVersion(db, v1))?.status, "changes_requested");
      await runTick();
      const msg = tg.to(DESIGNER, "sendMessage").reverse().find((x) => /درخواست اصلاح/.test(x.params.text))!;
      assert.match(msg.params.text, /لوگو را بزرگ‌تر کنید/);
    });

    test("version 2 links to the same content; approving the old version is refused", async () => {
      await run(photo(DESIGNER));
      const [d] = await db.query<{ id: string }>(`select id from media_distributions where sender_id = $1 and status = 'draft'`, [designerId]);
      await run(press(DESIGNER, `mc:${packId(d.id)}:${packId(contentId)}`));
      await run(press(DESIGNER, `mn:${packId(d.id)}`));
      [{ id: v2 }] = await db.query<{ id: string }>(`select id from content_versions where content_id = $1 and version_no = 2`, [contentId]);
      await assert.rejects(decide(db, v1, adminId, "approved", null), /نسخه جدیدتری/);
      tg.reset();
      await run(press(ADMIN, `ad:${packId(v1)}:a`));
      assert.equal(tg.alerts().length, 1);
      assert.equal((await db.query(`select 1 from content_versions where content_id = $1`, [contentId])).length, 2, "history kept");
    });

    test("approving version 2 moves to publication and tells the publisher; a second decision is refused", async () => {
      now = at("09:30");
      await run(press(ADMIN, `ad:${packId(v2)}:a`));
      const c = await getContent(db, contentId);
      assert.equal(c?.approval_status, "approved");
      assert.equal(c?.stage, "publication");
      const pubs = await db.query(`select 1 from publication_records where content_id = $1`, [contentId]);
      assert.equal(pubs.length, 0, "approval is not a publication record");
      assert.ok((await db.query(`select 1 from notification_jobs where kind = 'approval.ready' and user_id = $1`, [socialId])).length);
      await assert.rejects(decide(db, v2, adminId, "rejected", "x"), /قبلاً تصمیم/);
      const stats = await approvalStats(db, DAY, DAY);
      assert.equal(stats.decided, 2);
      assert.ok(stats.avg_minutes !== null);
    });

    test("scoring from the bot is tied to content, version and evaluator; unscored is not zero", async () => {
      await run(press(ADMIN, `aq:${packId(v2)}:8`));
      const scores = await scoresOf(db, contentId);
      assert.equal(scores.length, 1);
      assert.deepEqual([scores[0].score, scores[0].version_no, scores[0].evaluator], [8, 2, "مدیر"]);
      const q = await memberQuality(db, DAY, addDays(DAY, 7));
      assert.deepEqual(q.map((x) => [x.user_id, x.avg_score]), [[designerId, 8]]);
      assert.equal(q.find((x) => x.user_id === socialId), undefined, "no score is not zero");
      const contributors = await contributorsOf(db, contentId);
      assert.deepEqual(contributors.map((c) => [c.user_id, c.share_percent]), [[designerId, 100]]);
    });

    test("multi-criteria scores use configurable weights", async () => {
      assert.equal(weightedScore({ a: 10, b: 4 }, [{ key: "a", weight: 3 }, { key: "b", weight: 1 }]), 8.5);
      assert.equal(weightedScore({}, [{ key: "a", weight: 1 }]), null);
      const s = await scoreContent(db, contentId, v2, admin2Id, { criteria: { visual: 9, creativity: 7 } }, "خوب");
      assert.equal(s, 8);
    });
  });

  describe("manager approval reminders", () => {
    let v: string;
    test("first reminder after the delay, then at the interval; escalation to other admins", async () => {
      now = at("10:00");
      const r = await submitVersion(db, contentId, designerId, [], "نسخه سوم", now);
      v = r.versionId;
      await runTick();
      tg.reset();
      now = at("10:59");
      await runTick();
      assert.equal(tg.calls.filter((c) => /یادآوری مدیریتی/.test(c.params.text ?? "")).length, 0, "not before first_after_minutes");
      now = at("11:01");
      await runTick();
      const rem = tg.to(ADMIN, "sendMessage").find((c) => /یادآوری مدیریتی/.test(c.params.text))!;
      assert.ok(rem, "reminder sent");
      assert.deepEqual(tg.buttons(rem).map((b) => b.text), ["بررسی محتواها", "مشاهده موارد فوری", "یادآوری مجدد", "مشاهده پنل"]);
      tg.reset();
      now = at("12:00");
      await runTick();
      assert.equal(tg.calls.filter((c) => /یادآوری مدیریتی/.test(c.params.text ?? "")).length, 0, "respects the interval");
      now = at("18:30");
      await runTick();
      assert.equal(tg.calls.filter((c) => /یادآوری مدیریتی/.test(c.params.text ?? "")).length, 0, "outside allowed hours");
      now = at("09:01", addDays(DAY, 1));
      tg.reset();
      await runTick();
      assert.ok(tg.to(ADMIN2, "sendMessage").some((c) => /ارجاع تأیید/.test(c.params.text)), "escalated to the other admin");
    });

    test("a decision stops the reminders", async () => {
      await decide(db, v, adminId, "approved", null, now);
      now = at("15:00", addDays(DAY, 1));
      tg.reset();
      await runTick();
      assert.equal(tg.calls.filter((c) => /یادآوری مدیریتی/.test(c.params.text ?? "")).length, 0);
    });
  });

  describe("approval module switched off", () => {
    test("workflow continues without approval and submissions are refused; history is kept", async () => {
      await setFeatureEnabled(db, "content_approval", false, adminId);
      const c = parseContentInput({ title: "بدون تأیید", publish_date: addDays(DAY, 3), producer_id: designerId }, tehranInstant);
      if (!c.ok) throw new Error("c");
      const id = await createContent(db, c.value, adminId);
      await db.query(`update content_items set stage = 'review' where id = $1`, [id]);
      await completeStage(db, id, { userId: adminId, isAdmin: true });
      assert.equal((await getContent(db, id))?.stage, "publication");
      await assert.rejects(submitVersion(db, id, designerId, [], null), /فعال نیست/);
      tg.reset();
      await run(press(ADMIN, "a_approval"));
      assert.equal(tg.alerts().length, 1, "approval menu refused");
      assert.equal((await db.query(`select 1 from content_versions where content_id = $1`, [contentId])).length, 3, "past versions kept");
      await setFeatureEnabled(db, "content_approval", true, adminId);
    });
  });

  describe("telegram groups", () => {
    test("adding the bot to a group records it as inactive until an admin enables it", async () => {
      await run({ update_id: ++seq, my_chat_member: { chat: { id: -1001, type: "supergroup", title: "تیم مارکتینگ" } as never, from: user(ADMIN), date: 0, new_chat_member: { status: "member", user: user(999) } } });
      const [g] = await db.query<{ title: string; is_active: boolean }>(`select title, is_active from telegram_groups where chat_id = -1001`);
      assert.deepEqual(g, { title: "تیم مارکتینگ", is_active: false });
    });
  });
});
