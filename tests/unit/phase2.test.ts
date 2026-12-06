import assert from "node:assert/strict";
import { test } from "node:test";
import { jalaliToGregorian, mapRows, parseCsv, parseDate } from "../../src/lib/calendar/csv";
import { addDays, tehranInstant, tehranNow, weekStart } from "../../src/lib/dates";
import { render, sanitizeTemplate } from "../../src/lib/messages/templates";
import { choiceAnswer, firstQuestion, nextQuestion, parseTypedAnswer, validateRules, type Question } from "../../src/lib/reports/engine";
import { occursOn, parseRecurrence } from "../../src/lib/tasks/recurrence";
import { cb, packId, unpackId } from "../../src/lib/telegram/ids";

const q = (key: string, sort: number, extra: Partial<Question> = {}): Question =>
  ({ id: key, key, sort_order: sort, text: key, type: "single", required: true, options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], rules: [], allow_other: false, ...extra });

test("report engine: conditional jumps, defaults and end", () => {
  const qs = [
    q("done", 1, { type: "yes_no", rules: [{ when: "yes", goto: "help" }] }),
    q("reason", 2),
    q("help", 3, { type: "yes_no", rules: [{ when: "no", goto: "end" }] }),
    q("detail", 4, { type: "text" }),
  ];
  assert.equal(firstQuestion(qs)?.key, "done");
  assert.equal(nextQuestion(qs, qs[0], "yes")?.key, "help");
  assert.equal(nextQuestion(qs, qs[0], "no")?.key, "reason");
  assert.equal(nextQuestion(qs, qs[2], "no"), null);
  assert.equal(nextQuestion(qs, qs[2], "yes")?.key, "detail");
  assert.equal(nextQuestion(qs, qs[3], "x"), null);
  assert.equal(validateRules(qs), null);
  assert.match(validateRules([q("a", 1, { rules: [{ when: "a", goto: "a" }] })])!, /بعدی/);
  assert.match(validateRules([q("a", 1, { rules: [{ when: "a", goto: "zzz" }] })])!, /وجود ندارد/);
});

test("report engine: answer parsing", () => {
  assert.deepEqual(parseTypedAnswer(q("n", 1, { type: "number" }), "۱۲٬۵۰۰"), { ok: true, value: 12500 });
  assert.equal(parseTypedAnswer(q("u", 1, { type: "url" }), "instagram.com").ok, false);
  assert.equal(choiceAnswer(q("s", 1), "c").ok, false);
  assert.deepEqual(choiceAnswer(q("r", 1, { type: "rating" }), "4"), { ok: true, value: 4 });
});

test("dates: Tehran wall clock (UTC+3:30, no DST)", () => {
  assert.equal(tehranInstant("2026-12-06", "08:00").toISOString(), "2026-12-06T04:30:00.000Z");
  assert.equal(tehranInstant("2026-06-21", "08:00").toISOString(), "2026-06-21T04:30:00.000Z");
  assert.deepEqual(tehranNow(new Date("2026-12-06T20:45:00Z")), { date: "2026-12-07", time: "00:15", dow: 1, minutes: 15 });
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(weekStart("2026-12-10"), "2026-12-05", "Thursday → previous Saturday");
  assert.equal(weekStart("2026-12-05"), "2026-12-05");
});

test("CSV: quoting, delimiters, BOM, headers in Persian, Jalali dates", () => {
  assert.deepEqual(parseCsv('﻿a,b\n"x, y","he said ""hi"""\r\n'), [["a", "b"], ["x, y", 'he said "hi"']]);
  assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
  assert.equal(jalaliToGregorian(1405, 1, 1), "2026-03-21");
  assert.equal(parseDate("۱۴۰۵/۰۹/۱۵"), "2026-12-06");
  assert.equal(parseDate("2026/2/30"), null);
  const { rows, issues } = mapRows(parseCsv("عنوان,تاریخ,ساعت,اولویت\nپست,1405/09/15,9:30,فوری\n,1405/09/15,,\n"));
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].publishDate, rows[0].publishTime, rows[0].priority], ["2026-12-06", "09:30", "urgent"]);
  assert.equal(issues.length, 1);
  assert.equal(mapRows(parseCsv("foo,bar\n1,2")).issues.length, 2, "missing required columns");
});

test("recurrence rules", () => {
  const weekly = parseRecurrence({ freq: "weekly", days: [6, 1] })!;
  assert.equal(occursOn(weekly, "2026-12-05", null), true, "Saturday");
  assert.equal(occursOn(weekly, "2026-12-06", null), false);
  assert.equal(parseRecurrence({ freq: "weekly", days: [] }), null);
  const monthly = parseRecurrence({ freq: "monthly", day: 6, until: "2027-01-01" })!;
  assert.equal(occursOn(monthly, "2026-12-06", null), true);
  assert.equal(occursOn(monthly, "2027-01-06", null), false, "after until");
  const daily = parseRecurrence({ freq: "daily", working_days_only: true })!;
  assert.equal(occursOn(daily, "2026-12-11", null, [6, 0, 1, 2, 3, 4]), false, "Friday off");
  assert.equal(occursOn(daily, "2026-12-06", "2026-12-07"), false, "before start");
});

test("message templates escape values and keep only safe tags", () => {
  assert.equal(render("سلام {name} {missing}", { name: "<b>x</b>" }), "سلام &lt;b&gt;x&lt;/b&gt; {missing}");
  assert.equal(sanitizeTemplate('<b>ok</b><a href="x">link</a><script>'), "<b>ok</b>link");
});

test("packed ids fit Telegram's 64-byte callback limit", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(unpackId(packId(id)), id);
  assert.equal(packId(id).length, 22);
  assert.equal(unpackId("short"), null);
  assert.ok(cb("rt", packId(id), packId(id), "d").length <= 64);
  assert.throws(() => cb("x".repeat(70)));
});
