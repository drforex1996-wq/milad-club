export const TIMEZONE = "Asia/Tehran";

/** JS weekday numbers (0 = Sunday) in Iranian week order, with Persian names. */
export const WEEKDAYS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 6, label: "شنبه" },
  { value: 0, label: "یکشنبه" },
  { value: 1, label: "دوشنبه" },
  { value: 2, label: "سه‌شنبه" },
  { value: 3, label: "چهارشنبه" },
  { value: 4, label: "پنجشنبه" },
  { value: 5, label: "جمعه" },
];

/** Accepts "8:00", "08:00", "08:00:00" and Persian digits. Returns "HH:MM" or null. */
export function parseTimeOfDay(input: string): string | null {
  const s = toLatinDigits(input.trim());
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function toLatinDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function toPersianDigits(s: string | number): string {
  return String(s).replace(/[0-9]/g, (d) => String.fromCharCode(0x06f0 + Number(d)));
}

/** Jalali date (and optional time) in Tehran time, Persian digits. */
export function formatJalali(value: Date | string | null | undefined, withTime = false): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
  }).format(d);
}

/** "HH:MM:SS" from the database → "HH:MM" with Persian digits. */
export function formatTimeOfDay(value: string | null | undefined): string {
  if (!value) return "—";
  return toPersianDigits(value.slice(0, 5));
}

export function weekdayLabels(days: readonly number[]): string {
  return WEEKDAYS.filter((d) => days.includes(d.value)).map((d) => d.label).join("، ");
}
