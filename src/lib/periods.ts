import { addDays, isIsoDate, tehranNow, weekStart } from "./dates";
import { jalaliMonth, normalizeDateInput, toJalali } from "./jalali";

export const PRESETS = [
  { value: "today", label: "امروز" },
  { value: "week", label: "این هفته" },
  { value: "last_week", label: "هفته قبل" },
  { value: "month", label: "این ماه" },
  { value: "last_30", label: "۳۰ روز اخیر" },
  { value: "custom", label: "دلخواه" },
] as const;

/** Resolves a preset or a custom (Jalali or ISO) range to ISO dates. */
export function resolvePeriod(sp: { range?: string; from?: string; to?: string }, now = new Date()): { from: string; to: string; range: string } {
  const today = tehranNow(now).date;
  const from = normalizeDateInput(sp.from), to = normalizeDateInput(sp.to);
  if ((sp.range === "custom" || !sp.range) && isIsoDate(from) && isIsoDate(to) && from <= to) return { from, to, range: "custom" };
  switch (sp.range) {
    case "today": return { from: today, to: today, range: "today" };
    case "last_week": { const s = addDays(weekStart(today), -7); return { from: s, to: addDays(s, 6), range: "last_week" }; }
    case "month": { const j = toJalali(today); return { from: jalaliMonth(j.jy, j.jm).first, to: today, range: "month" }; }
    case "last_30": return { from: addDays(today, -29), to: today, range: "last_30" };
    default: return { from: weekStart(today), to: today, range: "week" };
  }
}
