import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import "../../src/lib/phases";
import { tehranInstant } from "../../src/lib/dates";
import type { Db } from "../../src/lib/db-types";
import { MiniAuthError, resolveCalendarEditor, type MiniUser } from "../../src/lib/mini/auth";
import { cancelMiniItem, createMiniItem, markMiniPublication, updateMiniItem, weekData } from "../../src/lib/mini/calendar";
import { parseMemberInput } from "../../src/lib/members/validation";
import { getContent } from "../../src/lib/repo/content";
import { setFeatureEnabled } from "../../src/lib/repo/features";
import { createMember, getMember, updateMember } from "../../src/lib/repo/members";
import { tick } from "../../src/lib/scheduler/tick";
import type { TelegramClient } from "../../src/lib/telegram/client";
import { freshDatabase, pgAvailable } from "../support/psql-db";

const skip = !pgAvailable() && "PostgreSQL not reachable";
// Saturday 2026-12-12 … Friday 2026-12-18 (Tehran).
const NOW = tehranInstant("2026-12-14", "10:00");

describe("Telegram Mini App calendar", { skip }, () => {
  let db: Db;
  let admin: string, sm: string, other: string;
  let smUser: MiniUser;
  const m = (o: Record<string, string | string[]>) => { const r = parseMemberInput({ work_days: ["6", "0", "1", "2", "3", "4"], ...o }); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.value; };
  let ig: string, bale: string;

  before(async () => {
    db = freshDatabase("mc_it_mini");
    admin = await createMember(db, m({ full_name: "مدیر", role: "ADMIN", email: "a@t.t" }), null);
    sm = await createMember(db, m({ full_name: "مدیر سوشال", can_edit_calendar: "on" }), admin);
    other = await createMember(db, m({ full_name: "عضو عادی" }), admin);
    for (const [u, t] of [[admin, 1], [sm, 2], [other, 3]] as const) await db.query(`insert into telegram_accounts (user_id, telegram_user_id, chat_id) values ($1, $2, $2)`, [u, t]);
    for (const f of ["daily_warmup", "daily_checkout", "delay_alerts"]) await setFeatureEnabled(db, f, false, admin);
    [{ id: ig }, { id: bale }] = await db.query<{ id: string }>(`select id from platforms where key in ('instagram', 'bale') order by sort_order`);
  });

  test("only linked, active calendar editors (or admins) get in", async () => {
    assert.equal((await getMember(db, sm))!.can_edit_calendar, true);
    smUser = await resolveCalendarEditor(db, 2);
    assert.deepEqual([smUser.userId, smUser.isAdmin], [sm, false]);
    assert.equal((await resolveCalendarEditor(db, 1)).isAdmin, true);
    await assert.rejects(resolveCalendarEditor(db, 3), (e: unknown) => e instanceof MiniAuthError && e.status === 403);
    await assert.rejects(resolveCalendarEditor(db, 999), (e: unknown) => e instanceof MiniAuthError && /متصل نیست/.test(e.message));
    await setFeatureEnabled(db, "content_calendar", false, admin);
    await assert.rejects(resolveCalendarEditor(db, 2), /فعال نیست/);
    await setFeatureEnabled(db, "content_calendar", true, admin);
  });

  let itemId: string;
  test("adding an item: it lands in the calendar with the adder as publisher", async () => {
    const bad = await createMiniItem(db, smUser, { title: "ی", date: "2026-12-15", platformIds: [] });
    assert.ok(!bad.ok && bad.errors.platform_ids);
    const r = await createMiniItem(db, smUser, { title: "ریلز یلدا", date: "2026-12-15", time: "18:30", platformIds: [ig, bale], caption: "شب یلدا مبارک" });
    assert.ok(r.ok);
    itemId = r.id;
    const c = (await getContent(db, itemId))!;
    assert.deepEqual([c.publish_date, c.publish_time, c.publisher_id, c.caption, c.platforms.length], ["2026-12-15", "18:30", sm, "شب یلدا مبارک", 2]);
    const [a] = await db.query<{ actor_type: string; actor_user_id: string }>(`select actor_type, actor_user_id from audit_logs where action = 'content.create' and entity_id = $1`, [itemId]);
    assert.deepEqual([a.actor_type, a.actor_user_id], ["member", sm]);
  });

  test("week view: Saturday to Friday, with platforms and options", async () => {
    const w = await weekData(db, null, NOW);
    assert.deepEqual([w.start, w.end, w.today], ["2026-12-12", "2026-12-18", "2026-12-14"]);
    assert.deepEqual(w.items.map((i) => [i.title, i.time, i.platforms.map((p) => p.status)]), [["ریلز یلدا", "18:30", [null, null]]]);
    assert.ok(w.platforms.length >= 3 && w.types.length >= 5);
    assert.equal((await weekData(db, "2026-12-20", NOW)).items.length, 0);
  });

  test("editing keeps what the Mini App does not show", async () => {
    await db.query(`update content_items set scenario = 'سناریو پنل', designer_id = $2 where id = $1`, [itemId, other]);
    const r = await updateMiniItem(db, smUser, itemId, { title: "ریلز شب یلدا", date: "2026-12-16", time: "", platformIds: [ig], caption: "متن جدید" });
    assert.ok(r.ok);
    const c = (await getContent(db, itemId))!;
    assert.deepEqual([c.title, c.publish_date, c.publish_time, c.platforms.map((p) => p.id), c.scenario, c.designer_id, c.publisher_id],
      ["ریلز شب یلدا", "2026-12-16", null, [ig], "سناریو پنل", other, sm]);
  });

  test("the bot asks the publisher on the publish day; the Mini App can answer too", async () => {
    await db.query(`update content_items set publish_date = '2026-12-14' where id = $1`, [itemId]);
    const tg: TelegramClient = { async call<T>() { return { message_id: 1 } as T; } };
    await setFeatureEnabled(db, "delay_alerts", true, admin);
    // Default due time 18:00 + 60 min threshold, before the 20:00 quiet hours.
    await tick(db, tg, tehranInstant("2026-12-14", "19:15"), { sleepMs: 0 });
    const asked = await db.query(`select 1 from notification_jobs where user_id = $1 and kind like 'alert.publication%'`, [sm]);
    assert.ok(asked.length >= 1, "publication follow-up goes to the social media manager");
    await markMiniPublication(db, smUser, itemId, ig, "published", null);
    assert.equal((await getContent(db, itemId))!.platforms[0].status, "published");
    await assert.rejects(markMiniPublication(db, smUser, itemId, ig, "maybe", null), /نامعتبر/);
  });

  test("cancelling keeps the item, marked cancelled", async () => {
    await cancelMiniItem(db, smUser, itemId);
    assert.equal((await getContent(db, itemId))!.status, "cancelled");
    await assert.rejects(cancelMiniItem(db, smUser, "not-a-uuid"), /نامعتبر/);
  });

  test("the permission can be turned off from the member form", async () => {
    const d = (await getMember(db, sm))!;
    await updateMember(db, sm, m({ full_name: d.full_name }), admin);
    await assert.rejects(resolveCalendarEditor(db, 2), /اجازه ویرایش تقویم/);
  });
});
