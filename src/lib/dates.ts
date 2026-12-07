import { TIMEZONE } from "./time";

/** Tehran calendar date "YYYY-MM-DD", time "HH:MM" and weekday (0 = Sunday) for an instant. */
export function tehranNow(now: Date = new Date()): { date: string; time: string; dow: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const time = `${get("hour")}:${get("minute")}`;
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { date, time, dow, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** Pure date arithmetic on "YYYY-MM-DD" strings. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Instant for a Tehran wall-clock date and time (Iran has no DST since 2022; offset read from Intl). */
export function tehranInstant(date: string, time = "00:00"): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const local = tehranNow(guess);
  const localAsUtc = new Date(`${local.date}T${local.time}:00Z`).getTime();
  return new Date(guess.getTime() - (localAsUtc - guess.getTime()));
}

/** Saturday that starts the Iranian week containing `date`. */
export function weekStart(date: string): string {
  const dow = dayOfWeek(date);
  return addDays(date, -((dow + 1) % 7));
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
