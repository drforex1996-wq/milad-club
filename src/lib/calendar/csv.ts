/**
 * Content calendar import from CSV (Excel: "Save as CSV UTF-8").
 * Parsing, header mapping and row validation are pure; the repository
 * checks references (types, platforms, people) and duplicates.
 */
import { isIsoDate } from "../dates";
import { parseTimeOfDay, toLatinDigits } from "../time";

/** RFC 4180 CSV parser (quotes, escaped quotes, CRLF, BOM). Also accepts ; or tab delimiters. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

/** Accepted header names (English or Persian) for each field. */
const HEADERS: Record<string, string[]> = {
  title: ["title", "عنوان"],
  topic: ["topic", "موضوع"],
  content_type: ["type", "content_type", "نوع", "نوع محتوا"],
  platforms: ["platforms", "platform", "پلتفرم", "پلتفرم‌ها", "پلتفرم ها"],
  publish_date: ["date", "publish_date", "تاریخ", "تاریخ انتشار"],
  publish_time: ["time", "publish_time", "ساعت", "ساعت انتشار"],
  audience: ["audience", "مخاطب", "مخاطب هدف"],
  scenario: ["scenario", "سناریو"],
  caption: ["caption", "کپشن"],
  cta: ["cta"],
  producer: ["producer", "مسئول تولید"],
  designer: ["designer", "مسئول طراحی"],
  editor: ["editor", "مسئول تدوین"],
  publisher: ["publisher", "مسئول انتشار"],
  priority: ["priority", "اولویت"],
  notes: ["notes", "توضیحات"],
};

export interface ImportRow {
  line: number;
  title: string;
  topic: string | null;
  contentType: string | null;
  platforms: string[];
  publishDate: string;
  publishTime: string | null;
  audience: string | null;
  scenario: string | null;
  caption: string | null;
  cta: string | null;
  producer: string | null;
  designer: string | null;
  editor: string | null;
  publisher: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  notes: string | null;
}

export interface ImportIssue { line: number; message: string }

const PRIORITY: Record<string, ImportRow["priority"]> = {
  low: "low", normal: "normal", high: "high", urgent: "urgent",
  "کم": "low", "عادی": "normal", "متوسط": "normal", "زیاد": "high", "بالا": "high", "فوری": "urgent",
};

/** Jalali → Gregorian (algorithm by Borkowski / jdf). Returns YYYY-MM-DD. */
export function jalaliToGregorian(jy: number, jm: number, jd: number): string {
  jy += 1595;
  let days = -355668 + 365 * jy + Math.floor(jy / 33) * 8 + Math.floor(((jy % 33) + 3) / 4) + jd + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const months = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > months[gm]; gm++) gd -= months[gm];
  return `${gy}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
}

/** Accepts 2026-03-21, 2026/03/21 or a Jalali date like 1405/01/01. */
export function parseDate(raw: string): string | null {
  const s = toLatinDigits(raw.trim()).replace(/\//g, "-");
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1700) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || (mo > 6 && d > 30)) return null;
    return jalaliToGregorian(y, mo, d);
  }
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isIsoDate(iso) ? iso : null;
}

export function mapRows(rows: string[][]): { rows: ImportRow[]; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  if (rows.length < 2) return { rows: [], issues: [{ line: 1, message: "فایل خالی است یا فقط سطر عنوان دارد." }] };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col: Record<string, number> = {};
  for (const [field, names] of Object.entries(HEADERS)) {
    const idx = header.findIndex((h) => names.includes(h));
    if (idx >= 0) col[field] = idx;
  }
  for (const req of ["title", "publish_date"]) {
    if (col[req] === undefined) issues.push({ line: 1, message: `ستون «${HEADERS[req][1]}» (${HEADERS[req][0]}) پیدا نشد.` });
  }
  if (issues.length) return { rows: [], issues };

  const out: ImportRow[] = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (f: string) => (col[f] === undefined ? "" : (r[col[f]] ?? "").trim());
    const opt = (f: string) => get(f) || null;
    const title = get("title");
    if (title.length < 2) { issues.push({ line, message: "عنوان خالی یا کوتاه است." }); return; }
    const date = parseDate(get("publish_date"));
    if (!date) { issues.push({ line, message: `تاریخ «${get("publish_date")}» نامعتبر است.` }); return; }
    let time: string | null = null;
    if (get("publish_time")) {
      time = parseTimeOfDay(get("publish_time"));
      if (!time) { issues.push({ line, message: `ساعت «${get("publish_time")}» نامعتبر است.` }); return; }
    }
    const pr = get("priority").toLowerCase();
    if (pr && !PRIORITY[pr]) { issues.push({ line, message: `اولویت «${get("priority")}» نامعتبر است.` }); return; }
    out.push({
      line, title: title.slice(0, 200), topic: opt("topic"), contentType: opt("content_type"),
      platforms: get("platforms").split(/[،,|]/).map((p) => p.trim()).filter(Boolean),
      publishDate: date, publishTime: time, audience: opt("audience"), scenario: opt("scenario"),
      caption: opt("caption"), cta: opt("cta"), producer: opt("producer"), designer: opt("designer"),
      editor: opt("editor"), publisher: opt("publisher"), priority: PRIORITY[pr] ?? "normal", notes: opt("notes"),
    });
  });
  return { rows: out, issues };
}

/** Same title + date is treated as the same item. */
export function importKey(row: Pick<ImportRow, "title" | "publishDate">): string {
  return `${row.publishDate}|${row.title.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

export const CSV_TEMPLATE = "title,date,time,type,platforms,topic,audience,caption,cta,producer,designer,editor,publisher,priority,notes\n"
  + "معرفی جشنواره,1405/09/20,18:00,reel,instagram|bale,جشنواره زمستانه,مشتریان,,همین حالا خرید کنید,,,,,high,\n";
