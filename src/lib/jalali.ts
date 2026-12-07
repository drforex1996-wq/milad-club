import { jalaliToGregorian, parseDate } from "./calendar/csv";
import { addDays, isIsoDate } from "./dates";

const fmt = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric" });

export const JALALI_MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];

export function toJalali(iso: string): { jy: number; jm: number; jd: number } {
  const parts = fmt.formatToParts(new Date(`${iso}T12:00:00Z`));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { jy: get("year"), jm: get("month"), jd: get("day") };
}

/** "1405/09/15" for form fields. */
export function toJalaliString(iso: string | null | undefined): string {
  if (!iso || !isIsoDate(iso)) return "";
  const { jy, jm, jd } = toJalali(iso);
  return `${jy}/${String(jm).padStart(2, "0")}/${String(jd).padStart(2, "0")}`;
}

/** Accepts Jalali (1405/09/15) or Gregorian (2026-12-06) input; returns ISO or the raw value for validation to reject. */
export function normalizeDateInput(raw: string | undefined | null): string {
  const v = (raw ?? "").trim();
  if (!v) return "";
  return parseDate(v) ?? v;
}

export function jalaliMonth(jy: number, jm: number): { first: string; days: number; label: string } {
  const first = jalaliToGregorian(jy, jm, 1);
  const next = jm === 12 ? jalaliToGregorian(jy + 1, 1, 1) : jalaliToGregorian(jy, jm + 1, 1);
  const days = Math.round((new Date(`${next}T00:00:00Z`).getTime() - new Date(`${first}T00:00:00Z`).getTime()) / 86400000);
  return { first, days, label: `${JALALI_MONTHS[jm - 1]} ${jy.toLocaleString("fa-IR", { useGrouping: false })}` };
}

/** Weeks (Saturday first) covering a Jalali month; null = padding day of another month. */
export function monthGrid(jy: number, jm: number): (string | null)[][] {
  const { first, days } = jalaliMonth(jy, jm);
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 1) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => addDays(first, i))];
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function shiftMonth(jy: number, jm: number, delta: number): { jy: number; jm: number } {
  const idx = jy * 12 + (jm - 1) + delta;
  return { jy: Math.floor(idx / 12), jm: (idx % 12) + 1 };
}

export const WEEK_HEADER = ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"];
