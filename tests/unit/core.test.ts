import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { generateToken, hashPassword, passwordProblem, safeEqual, sha256Hex, verifyPassword } from "../../src/lib/crypto";
import { FEATURES, dependents, isImplemented, usableFeatures } from "../../src/lib/features/registry";
import { parseMemberInput } from "../../src/lib/members/validation";
import { isActionAllowed, mainMenuKeyboard, visibleItems } from "../../src/lib/telegram/menus";
import { escapeHtml } from "../../src/lib/telegram/texts";
import { parseUpdate, verifyWebhookSecret } from "../../src/lib/telegram/webhook";
import { createTelegramClient, TelegramApiError } from "../../src/lib/telegram/client";
import { formatJalali, parseTimeOfDay, toPersianDigits } from "../../src/lib/time";
import { diff } from "../../src/lib/repo/audit";

test("tokens are URL-safe, unique and valid /start payloads", () => {
  const a = generateToken(), b = generateToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
  assert.match(sha256Hex(a), /^[0-9a-f]{64}$/);
});

test("password hashing round-trips and rejects wrong passwords", async () => {
  const h = await hashPassword("Correct-horse-42");
  assert.match(h, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword("Correct-horse-42", h), true);
  assert.equal(await verifyPassword("correct-horse-42", h), false);
  assert.equal(await verifyPassword("x", null), false);
  assert.equal(await verifyPassword("x", "garbage"), false);
  assert.notEqual(await hashPassword("Correct-horse-42"), h, "salted");
});

test("password policy", () => {
  assert.ok(passwordProblem("short1"));
  assert.ok(passwordProblem("onlyletterslong"));
  assert.equal(passwordProblem("letters-and-123"), null);
});

test("constant-time compare", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
});

test("webhook secret check", () => {
  const secret = "s".repeat(40);
  assert.equal(verifyWebhookSecret(secret, secret), true);
  assert.equal(verifyWebhookSecret("wrong", secret), false);
  assert.equal(verifyWebhookSecret(null, secret), false);
  assert.equal(verifyWebhookSecret("short", "short"), false, "weak configured secret is refused");
  assert.equal(parseUpdate({ update_id: 5 })?.update_id, 5);
  assert.equal(parseUpdate({ update_id: "5" }), null);
  assert.equal(parseUpdate(null), null);
});

test("feature registry matches the seed migration", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261206000002_feature_flags_seed.sql"), "utf8");
  const rows = [...sql.matchAll(/\('([a-z_]+)',\s*'[^']*',\s*'[^']*',\s*'[a-z]+',\s*(\d),\s*(true|false),\s*(true|false),\s*'\{([a-z_,]*)\}'/g)];
  assert.equal(rows.length, FEATURES.length, "same number of features");
  for (const [, key, phase, core, enabled, deps] of rows) {
    const def = FEATURES.find((f) => f.key === key);
    assert.ok(def, `${key} is in the registry`);
    assert.equal(def.phase, Number(phase), `${key} phase`);
    assert.equal(def.core, core === "true", `${key} core`);
    assert.equal(def.defaultEnabled, enabled === "true", `${key} default`);
    assert.deepEqual([...def.dependsOn].sort(), deps ? deps.split(",").sort() : [], `${key} dependencies`);
  }
});

test("default enabled/disabled sets follow the spec", () => {
  const on = FEATURES.filter((f) => !f.core && f.defaultEnabled).map((f) => f.key).sort();
  assert.deepEqual(on, ["content_calendar", "daily_checkout", "daily_warmup", "delay_alerts", "interactive_reporting",
    "publication_tracking", "task_management", "weekly_report"]);
  assert.equal(FEATURES.filter((f) => !f.core && !f.defaultEnabled).length, 12);
  assert.deepEqual(dependents("content_approval"), ["manager_approval_reminders"]);
});

test("only implemented features are usable", () => {
  assert.equal(isImplemented("team_management"), true);
  assert.equal(isImplemented("content_calendar", 1), false);
  assert.equal(isImplemented("content_calendar", 2), true);
  assert.deepEqual([...usableFeatures(["team_management", "content_calendar", "nope"], 1)], ["team_management"]);
  assert.deepEqual([...usableFeatures(["team_management", "content_calendar", "idea_bank"], 2)], ["team_management", "content_calendar"]);
});

test("bot menu shows no button without a working handler", () => {
  const all = new Set(FEATURES.map((f) => f.key));
  const member = visibleItems("TEAM_MEMBER", all, 1).map((i) => i.action);
  assert.deepEqual(member, ["profile", "help"]);
  const admin = mainMenuKeyboard("ADMIN", all, "https://panel.example.com", 1).inline_keyboard.flat();
  assert.deepEqual(admin.map((b) => b.callback_data ?? b.url), ["https://panel.example.com", "profile", "help"]);
  // Panel button disappears without a URL instead of being broken.
  assert.equal(mainMenuKeyboard("ADMIN", all, null, 1).inline_keyboard.flat().length, 2);
  // In phase 2 the calendar items appear when their feature is on…
  assert.ok(visibleItems("TEAM_MEMBER", all, 2).some((i) => i.action === "today"));
  // …and disappear when it is off.
  const noCalendar = new Set([...all].filter((k) => k !== "content_calendar"));
  assert.ok(!visibleItems("TEAM_MEMBER", noCalendar, 2).some((i) => i.action === "today"));
  assert.equal(isActionAllowed("tasks", "TEAM_MEMBER", all, 1), false, "phase 2 action refused in phase 1");
  assert.deepEqual(visibleItems("TEAM_MEMBER", all, 2).map((i) => i.action), ["today", "tomorrow", "after", "tasks", "report", "pub", "blocker", "profile", "help"]);
  assert.equal(isActionAllowed("panel", "ADMIN", all, 1), false, "URL buttons are not callbacks");
  assert.equal(isActionAllowed("profile", "TEAM_MEMBER", all, 1), true);
});

test("member form validation", () => {
  const ok = parseMemberInput({
    full_name: "  علی   رضایی ", role: "TEAM_MEMBER", work_days: ["6", "0", "1"],
    work_start: "۰۸:۳۰", work_end: "17:00", platform_ids: [], can_send_media: "on",
  });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.fullName, "علی رضایی");
    assert.equal(ok.value.workStart, "08:30");
    assert.deepEqual(ok.value.workDays, [6, 0, 1], "Saturday first");
    assert.equal(ok.value.canSendMedia, true);
    assert.equal(ok.value.canBroadcast, false);
  }

  const bad = parseMemberInput({ full_name: "a", role: "MANAGER", work_days: [], work_start: "17:00", work_end: "09:00", email: "nope" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.deepEqual(Object.keys(bad.errors).sort(), ["email", "full_name", "role", "work_days", "work_end"]);

  const admin = parseMemberInput({ full_name: "مدیر", role: "ADMIN", work_days: ["6"] });
  assert.equal(admin.ok, false, "admins need an email");

  const self = parseMemberInput({ full_name: "خود", work_days: ["6"], manager_id: "00000000-0000-0000-0000-000000000001" }, { selfId: "00000000-0000-0000-0000-000000000001" });
  assert.equal(self.ok, false, "cannot manage self");
});

test("time helpers", () => {
  assert.equal(parseTimeOfDay("8:05"), "08:05");
  assert.equal(parseTimeOfDay("24:00"), null);
  assert.equal(parseTimeOfDay("۱۶:۰۰"), "16:00");
  assert.equal(toPersianDigits("08:00"), "۰۸:۰۰");
  assert.match(formatJalali(new Date("2026-03-21T12:00:00Z")), /۱۴۰۵/);
  assert.equal(formatJalali(null), "—");
});

test("HTML escaping for Telegram", () => {
  assert.equal(escapeHtml("<b>&"), "&lt;b&gt;&amp;");
});

test("audit diff keeps only changed fields", () => {
  assert.deepEqual(diff({ a: 1, b: [1, 2] }, { a: 1, b: [1, 3] }), { previous: { b: [1, 2] }, next: { b: [1, 3] } });
  assert.equal(diff({ a: 1 }, { a: 1 }), null);
});

test("telegram client: errors, blocked users and short rate-limit retry", async () => {
  const token = "123456:" + "A".repeat(35);
  const calls: string[] = [];
  const responses = [
    { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 1 } },
    { ok: true, result: { message_id: 1 } },
    { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" },
  ];
  const fetchImpl = (async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify(responses.shift()));
  }) as unknown as typeof fetch;
  const slept: number[] = [];
  const tg = createTelegramClient(token, { fetchImpl, sleep: async (ms) => { slept.push(ms); } });

  assert.deepEqual(await tg.call("sendMessage", { chat_id: 1, text: "x" }), { message_id: 1 });
  assert.deepEqual(slept, [1000]);
  await assert.rejects(tg.call("sendMessage", { chat_id: 1, text: "x" }), (e: unknown) => {
    assert.ok(e instanceof TelegramApiError);
    assert.equal(e.isBlocked, true);
    assert.ok(!e.message.includes(token), "token never appears in errors");
    return true;
  });
  assert.throws(() => createTelegramClient("bad"), /invalid format/);
});
