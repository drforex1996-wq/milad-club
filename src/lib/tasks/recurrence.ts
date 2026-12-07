import { dayOfWeek, isIsoDate } from "../dates";

export interface Recurrence {
  freq: "daily" | "weekly" | "monthly";
  /** weekly: JS weekdays (0 = Sunday) */
  days?: number[];
  /** monthly: day of the Gregorian month 1–28 */
  day?: number;
  /** last date (inclusive) */
  until?: string;
  /** deadline time of each occurrence, Tehran "HH:MM" */
  deadline_time?: string;
  /** daily: skip non-working days of the assignee */
  working_days_only?: boolean;
}

export function parseRecurrence(input: unknown): Recurrence | null {
  if (!input || typeof input !== "object") return null;
  const r = input as Record<string, unknown>;
  if (r.freq !== "daily" && r.freq !== "weekly" && r.freq !== "monthly") return null;
  const out: Recurrence = { freq: r.freq };
  if (r.freq === "weekly") {
    const days = Array.isArray(r.days) ? [...new Set(r.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
    if (!days.length) return null;
    out.days = days;
  }
  if (r.freq === "monthly") {
    const day = Number(r.day);
    if (!Number.isInteger(day) || day < 1 || day > 28) return null;
    out.day = day;
  }
  if (r.until !== undefined && r.until !== null && r.until !== "") {
    if (!isIsoDate(r.until)) return null;
    out.until = r.until;
  }
  if (typeof r.deadline_time === "string" && /^\d{2}:\d{2}$/.test(r.deadline_time)) out.deadline_time = r.deadline_time;
  if (r.working_days_only) out.working_days_only = true;
  return out;
}

export function occursOn(rule: Recurrence, date: string, startDate: string | null, workDays?: number[]): boolean {
  if (startDate && date < startDate) return false;
  if (rule.until && date > rule.until) return false;
  const dow = dayOfWeek(date);
  switch (rule.freq) {
    case "daily":
      return !rule.working_days_only || !workDays || workDays.includes(dow);
    case "weekly":
      return !!rule.days?.includes(dow);
    case "monthly":
      return Number(date.slice(8, 10)) === rule.day;
  }
}

export function describeRecurrence(rule: Recurrence): string {
  const names = ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"];
  if (rule.freq === "daily") return rule.working_days_only ? "هر روز کاری" : "هر روز";
  if (rule.freq === "weekly") return `هر هفته: ${(rule.days ?? []).map((d) => names[d]).join("، ")}`;
  return `هر ماه، روز ${rule.day}`;
}
