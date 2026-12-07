import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { hashPassword } from "../../src/lib/crypto";
import type { Db } from "../../src/lib/db-types";
import { parseMemberInput, type MemberInput } from "../../src/lib/members/validation";
import { listAudit } from "../../src/lib/repo/audit";
import { getSession, login, logout } from "../../src/lib/repo/auth";
import { createBotStore } from "../../src/lib/repo/bot-store";
import { createJobTitle, deleteJobTitle, listJobTitles } from "../../src/lib/repo/catalog";
import { getAttentionItems, getDashboardStats } from "../../src/lib/repo/dashboard";
import { enabledFeaturesFor, listFeatures, setFeatureEnabled, upsertAssignment } from "../../src/lib/repo/features";
import { issueInvitation, listInvitations } from "../../src/lib/repo/invitations";
import { createMember, deleteMember, getMember, listMembers, setMemberStatus, setPassword, unlinkTelegram, updateMember } from "../../src/lib/repo/members";
import { getSettings, updateSettings } from "../../src/lib/repo/settings";
import { handleUpdate, type BotDeps } from "../../src/lib/telegram/bot";
import type { TelegramClient } from "../../src/lib/telegram/client";
import type { TgUpdate } from "../../src/lib/telegram/types";
import { freshDatabase, pgAvailable } from "../support/psql-db";

const skip = !pgAvailable() && "PostgreSQL not reachable (set TEST_PGHOST/TEST_PGPORT)";

function input(overrides: Record<string, string | string[]> = {}): MemberInput {
  const r = parseMemberInput({ full_name: "عضو آزمایشی", work_days: ["6", "0", "1", "2", "3"], ...overrides });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.value;
}

class FakeTelegram implements TelegramClient {
  calls: { method: string; params: Record<string, any> }[] = [];
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    this.calls.push({ method, params: params as Record<string, any> });
    return { message_id: this.calls.length } as T;
  }
  last(method?: string) {
    const list = method ? this.calls.filter((c) => c.method === method) : this.calls;
    return list[list.length - 1];
  }
  buttons(method = "sendMessage"): string[] {
    const kb = this.last(method)?.params.reply_markup?.inline_keyboard ?? [];
    return kb.flat().map((b: any) => b.callback_data ?? b.url);
  }
}

let updateSeq = 1000;
const tgUser = (id: number) => ({ id, is_bot: false, first_name: "Test", username: `user${id}`, language_code: "fa" });
const msg = (from: number, text: string, chatType: "private" | "group" = "private"): TgUpdate => ({
  update_id: ++updateSeq,
  message: { message_id: updateSeq, from: tgUser(from), chat: { id: chatType === "private" ? from : -100, type: chatType }, date: 0, text },
});
const cb = (from: number, data: string): TgUpdate => ({
  update_id: ++updateSeq,
  callback_query: { id: `cb${updateSeq}`, from: tgUser(from), data, message: { message_id: 1, chat: { id: from, type: "private" }, date: 0 } },
});

describe("phase 1 integration", { skip }, () => {
  let db: Db;
  let adminId: string;
  let designerTitle: string;

  before(async () => {
    db = freshDatabase("mc_it_phase1");
    adminId = await createMember(db, input({ full_name: "ادمین اصلی", role: "ADMIN", email: "admin@milad.test" }), null);
    await setPassword(db, adminId, await hashPassword("Strong-pass-123"), null);
    designerTitle = await createJobTitle(db, "Graphic Designer", null, adminId);
  });

  describe("admin authentication", () => {
    test("wrong password fails; right password creates a working session", async () => {
      const bad = await login(db, "admin@milad.test", "nope", { ip: "1.1.1.1", userAgent: null });
      assert.deepEqual(bad, { ok: false, reason: "invalid" });
      const unknown = await login(db, "ghost@milad.test", "Strong-pass-123", { ip: "1.1.1.1", userAgent: null });
      assert.deepEqual(unknown, { ok: false, reason: "invalid" });

      const ok = await login(db, "  ADMIN@milad.test ", "Strong-pass-123", { ip: "1.1.1.1", userAgent: "test" });
      assert.ok(ok.ok);
      if (!ok.ok) return;
      const session = await getSession(db, ok.token);
      assert.equal(session?.userId, adminId);
      assert.equal(await getSession(db, "x".repeat(43)), null, "unknown token");
      await logout(db, ok.token);
      assert.equal(await getSession(db, ok.token), null, "logged-out token");
    });

    test("repeated failures lock the account temporarily", async () => {
      for (let i = 0; i < 5; i++) await login(db, "admin@milad.test", "wrong", { ip: `9.9.9.${i}`, userAgent: null });
      const locked = await login(db, "admin@milad.test", "Strong-pass-123", { ip: "2.2.2.2", userAgent: null });
      assert.deepEqual(locked, { ok: false, reason: "rate_limited" });
      await db.query(`delete from login_attempts`);
    });

    test("team members cannot log into the panel", async () => {
      const id = await createMember(db, input({ full_name: "عضو بدون دسترسی", email: "member@milad.test" }), adminId);
      await db.query(`update users set password_hash = $2 where id = $1`, [id, await hashPassword("Strong-pass-123")]);
      const r = await login(db, "member@milad.test", "Strong-pass-123", { ip: null, userAgent: null });
      assert.deepEqual(r, { ok: false, reason: "invalid" });
    });

    test("demoting or deactivating an admin ends their sessions", async () => {
      const second = await createMember(db, input({ full_name: "ادمین دوم", role: "ADMIN", email: "second@milad.test" }), adminId);
      await setPassword(db, second, await hashPassword("Strong-pass-456"), adminId);
      const s = await login(db, "second@milad.test", "Strong-pass-456", { ip: null, userAgent: null });
      assert.ok(s.ok);
      if (!s.ok) return;
      await updateMember(db, second, input({ full_name: "ادمین دوم", role: "TEAM_MEMBER", email: "second@milad.test" }), adminId);
      assert.equal(await getSession(db, s.token), null);
    });
  });

  describe("member management", () => {
    test("create, list, search and update with an audit diff", async () => {
      const id = await createMember(db, input({ full_name: "سارا محمدی", job_title_id: designerTitle }), adminId);
      const { rows } = await listMembers(db, { q: "سارا" });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].job_title, "Graphic Designer");
      assert.equal(rows[0].telegram_linked, false);

      await updateMember(db, id, input({ full_name: "سارا محمدی", job_title_id: designerTitle, work_start: "09:00" }), adminId);
      const m = await getMember(db, id);
      assert.equal(m?.work_start.slice(0, 5), "09:00");
      const [entry] = await listAudit(db, { entityId: id, action: "member.update" });
      assert.deepEqual(entry.previous_value, { work_start: "08:00" });
      assert.deepEqual(entry.new_value, { work_start: "09:00" });
    });

    test("job title is independent of role and cannot be deleted while in use", async () => {
      const id = await createMember(db, input({ full_name: "ادمین گرافیست", role: "ADMIN", email: "gd@milad.test", job_title_id: designerTitle }), adminId);
      const m = await getMember(db, id);
      assert.equal(m?.role, "ADMIN");
      assert.equal(m?.job_title, "Graphic Designer");
      await assert.rejects(deleteJobTitle(db, designerTitle, adminId), /اختصاص دارد/);
      assert.ok((await listJobTitles(db)).some((j) => j.id === designerTitle));
    });

    test("management cycles are refused", async () => {
      const a = await createMember(db, input({ full_name: "مدیر الف" }), adminId);
      const b = await createMember(db, input({ full_name: "عضو ب", manager_id: a }), adminId);
      await assert.rejects(updateMember(db, a, input({ full_name: "مدیر الف", manager_id: b }), adminId), /چرخه/);
    });

    test("the last active admin is protected", async () => {
      await assert.rejects(setMemberStatus(db, adminId, "inactive", adminId), /خودتان/);
      await assert.rejects(updateMember(db, adminId, input({ full_name: "ادمین اصلی", role: "TEAM_MEMBER", email: "admin@milad.test" }), adminId), /خودتان/);
    });
  });

  describe("telegram onboarding and bot", () => {
    let memberId: string;
    let token: string;
    const tg = new FakeTelegram();
    let deps: BotDeps;

    before(async () => {
      deps = { store: createBotStore(db), db, tg, panelUrl: "https://panel.milad.test", phase: 1 };
      memberId = await createMember(db, input({ full_name: "رضا <سوشال>", platform_ids: [] }), adminId);
      ({ token } = await issueInvitation(db, memberId, 72, adminId));
    });

    test("strangers get no data", async () => {
      assert.equal(await handleUpdate(msg(5001, "/start"), deps), "done");
      assert.match(tg.last()!.params.text, /لینک دعوت/);
      assert.equal(tg.last()!.params.reply_markup, undefined, "no menu for strangers");
      await handleUpdate(cb(5001, "profile"), deps);
      assert.equal(tg.last("answerCallbackQuery")!.params.show_alert, true);
    });

    test("invite link connects the account by Telegram id and shows the member menu", async () => {
      assert.equal(await handleUpdate(msg(7001, `/start ${token}`), deps), "done");
      const sent = tg.last("sendMessage")!;
      assert.match(sent.params.text, /با موفقیت متصل شد/);
      assert.match(sent.params.text, /رضا &lt;سوشال&gt;/, "name is HTML-escaped");
      assert.deepEqual(tg.buttons(), ["profile", "help"]);
      const m = await getMember(db, memberId);
      assert.equal(m?.telegram_user_id, 7001);
      assert.equal((await listInvitations(db, memberId))[0].state, "used");
    });

    test("a second person cannot reuse the link", async () => {
      await handleUpdate(msg(7002, `/start ${token}`), deps);
      assert.match(tg.last("sendMessage")!.params.text, /قبلاً استفاده شده/);
      await handleUpdate(msg(7003, "/start not-a-valid-token-but-long"), deps);
      assert.match(tg.last("sendMessage")!.params.text, /معتبر نیست/);
    });

    test("menu navigation edits the same message", async () => {
      await handleUpdate(cb(7001, "profile"), deps);
      const edit = tg.last("editMessageText")!;
      assert.match(edit.params.text, /پروفایل من/);
      assert.match(edit.params.text, /شنبه/);
      assert.deepEqual(edit.params.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data), ["menu"]);
      await handleUpdate(cb(7001, "menu"), deps);
      assert.match(tg.last("editMessageText")!.params.text, /منوی اصلی/);
    });

    test("forged or not-yet-built actions are refused", async () => {
      await handleUpdate(cb(7001, "tasks"), deps);
      assert.equal(tg.last("answerCallbackQuery")!.params.show_alert, true);
      await handleUpdate(cb(7001, "a_broadcast"), deps);
      assert.equal(tg.last("answerCallbackQuery")!.params.show_alert, true);
    });

    test("duplicate webhook deliveries are processed once", async () => {
      const u = cb(7001, "help");
      const before = tg.calls.length;
      assert.equal(await handleUpdate(u, deps), "done");
      assert.equal(await handleUpdate(u, deps), "duplicate");
      assert.equal(tg.calls.length - before, 2, "one answer + one edit");
    });

    test("group chats are ignored", async () => {
      const before = tg.calls.length;
      assert.equal(await handleUpdate(msg(7001, "/start", "group"), deps), "ignored");
      assert.equal(tg.calls.length, before);
    });

    test("admins see the panel button", async () => {
      const { token: adminToken } = await issueInvitation(db, adminId, 1, adminId);
      await handleUpdate(msg(9001, `/start ${adminToken}`), deps);
      assert.deepEqual(tg.buttons(), ["https://panel.milad.test", "profile", "help"]);
    });

    test("blocking the bot is recorded", async () => {
      await handleUpdate({ update_id: ++updateSeq, my_chat_member: { chat: { id: 7001, type: "private" }, from: tgUser(7001), date: 0, new_chat_member: { status: "kicked", user: tgUser(1) } } }, deps);
      assert.equal((await getMember(db, memberId))?.telegram_blocked, true);
      assert.ok((await getAttentionItems(db)).some((i) => i.kind === "blocked" && i.id === memberId));
      await handleUpdate({ update_id: ++updateSeq, my_chat_member: { chat: { id: 7001, type: "private" }, from: tgUser(7001), date: 0, new_chat_member: { status: "member", user: tgUser(1) } } }, deps);
      assert.equal((await getMember(db, memberId))?.telegram_blocked, false);
    });

    test("deactivated members lose access immediately; reactivation restores it", async () => {
      await setMemberStatus(db, memberId, "inactive", adminId, "test");
      await handleUpdate(cb(7001, "profile"), deps);
      assert.equal(tg.last("answerCallbackQuery")!.params.show_alert, true);
      await handleUpdate(msg(7001, "سلام"), deps);
      assert.match(tg.last("sendMessage")!.params.text, /غیرفعال/);
      await setMemberStatus(db, memberId, "active", adminId);
      await handleUpdate(msg(7001, "سلام"), deps);
      assert.deepEqual(tg.buttons(), ["profile", "help"]);
    });

    test("cannot issue an invite to a linked member; unlink then re-invite works", async () => {
      await assert.rejects(issueInvitation(db, memberId, 72, adminId), /متصل است/);
      await unlinkTelegram(db, memberId, adminId, "phone changed");
      await handleUpdate(msg(7001, "/start"), deps);
      assert.match(tg.last("sendMessage")!.params.text, /لینک دعوت/, "old account no longer recognised");
      const { token: t2 } = await issueInvitation(db, memberId, 72, adminId);
      await handleUpdate(msg(7010, `/start ${t2}`), deps);
      assert.equal((await getMember(db, memberId))?.telegram_user_id, 7010);
    });

    test("deleting a member keeps history but removes access", async () => {
      await deleteMember(db, memberId, adminId, "left the team");
      assert.equal(await getMember(db, memberId), null);
      await handleUpdate(msg(7010, "/start"), deps);
      assert.match(tg.last("sendMessage")!.params.text, /لینک دعوت/);
      const history = await listAudit(db, { entityId: memberId });
      assert.ok(history.some((h) => h.action === "member.delete"));
      assert.ok(history.some((h) => h.action === "telegram.link"));
    });
  });

  describe("feature control center", () => {
    test("core features cannot be switched off", async () => {
      await assert.rejects(setFeatureEnabled(db, "authentication", false, adminId), /قابل غیرفعال‌سازی نیستند/);
    });

    test("scoped enable and dependency handling, with audit", async () => {
      const designer = await createMember(db, input({ full_name: "طراح", job_title_id: designerTitle }), adminId);
      assert.ok(!(await enabledFeaturesFor(db, designer)).includes("idea_bank"));
      await upsertAssignment(db, "idea_bank", { type: "job_title", id: designerTitle }, true, adminId);
      assert.ok((await enabledFeaturesFor(db, designer)).includes("idea_bank"));

      await setFeatureEnabled(db, "content_calendar", false, adminId, "test");
      const features = await listFeatures(db);
      assert.equal(features.find((f) => f.key === "publication_tracking")?.effective, false, "dependent feature turns off");
      assert.equal(features.find((f) => f.key === "publication_tracking")?.enabled, true, "its own setting is kept");
      await setFeatureEnabled(db, "content_calendar", true, adminId);
      assert.equal((await listFeatures(db)).find((f) => f.key === "publication_tracking")?.effective, true);

      const log = await listAudit(db, { action: "feature." });
      assert.ok(log.some((l) => l.action === "feature.disable" && l.entity_id === "content_calendar" && l.reason === "test"));
      assert.ok(log.some((l) => l.action === "feature.assign"));
    });
  });

  describe("settings and dashboard", () => {
    test("settings validate and are audited", async () => {
      await assert.rejects(updateSettings(db, { invitation_ttl_hours: 0 }, adminId));
      await updateSettings(db, { org_name: "بازار میلاد", brand_colors: { primary: "#111111", secondary: "#00AEEF", dark: "#000034", accent: "#D71920" } }, adminId);
      const s = await getSettings(db);
      assert.equal(s.brand_colors.primary, "#111111");
      assert.equal(s.invitation_ttl_hours, 72);
      const log = await listAudit(db, { action: "settings." });
      assert.equal(log.length, 1, "only the changed key is logged");
    });

    test("dashboard counts", async () => {
      const s = await getDashboardStats(db);
      assert.ok(s.active_members >= 3);
      assert.ok(s.admins >= 2);
      assert.equal(s.enabled_features, 12, "4 core + 8 default; per-title overrides do not count");
    });
  });
});
