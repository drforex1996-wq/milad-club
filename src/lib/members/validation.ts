import { parseTimeOfDay } from "../time";

export type Role = "ADMIN" | "TEAM_MEMBER";

export interface MemberInput {
  fullName: string;
  avatarUrl: string | null;
  role: Role;
  jobTitleId: string | null;
  responsibilities: string | null;
  managerId: string | null;
  email: string | null;
  workDays: number[];
  workStart: string;
  workEnd: string;
  /** null = use the job-title or organisation default */
  warmupTime: string | null;
  checkoutTime: string | null;
  middayTime: string | null;
  platformIds: string[];
  canSendMedia: boolean;
  canEditCalendar: boolean;
  canBroadcast: boolean;
}

/** Raw form values: a field is a string, a list of strings (checkbox groups) or missing. */
export type RawForm = Record<string, string | string[] | undefined>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

function str(form: RawForm, key: string): string {
  const v = form[key];
  return (Array.isArray(v) ? v[0] ?? "" : v ?? "").trim();
}

function list(form: RawForm, key: string): string[] {
  const v = form[key];
  if (v === undefined) return [];
  return (Array.isArray(v) ? v : [v]).map((s) => s.trim()).filter(Boolean);
}

function bool(form: RawForm, key: string): boolean {
  const v = str(form, key);
  return v === "on" || v === "true" || v === "1";
}

function optionalUuid(form: RawForm, key: string, errors: Record<string, string>, msg: string): string | null {
  const v = str(form, key);
  if (!v) return null;
  if (!isUuid(v)) { errors[key] = msg; return null; }
  return v;
}

export function parseMemberInput(form: RawForm, opts: { selfId?: string } = {}): ParseResult<MemberInput> {
  const errors: Record<string, string> = {};

  const fullName = str(form, "full_name").replace(/\s+/g, " ");
  if (fullName.length < 2) errors.full_name = "نام و نام خانوادگی را وارد کنید.";
  else if (fullName.length > 120) errors.full_name = "نام حداکثر ۱۲۰ کاراکتر است.";

  const avatarUrl = str(form, "avatar_url") || null;
  if (avatarUrl && !/^https:\/\/\S+$/.test(avatarUrl)) errors.avatar_url = "آدرس تصویر باید با https شروع شود.";

  const roleRaw = str(form, "role") || "TEAM_MEMBER";
  if (roleRaw !== "ADMIN" && roleRaw !== "TEAM_MEMBER") errors.role = "نقش نامعتبر است.";
  const role = (roleRaw === "ADMIN" ? "ADMIN" : "TEAM_MEMBER") as Role;

  const jobTitleId = optionalUuid(form, "job_title_id", errors, "عنوان شغلی نامعتبر است.");
  const managerId = optionalUuid(form, "manager_id", errors, "مدیر مستقیم نامعتبر است.");
  if (managerId && opts.selfId && managerId === opts.selfId) errors.manager_id = "عضو نمی‌تواند مدیر خودش باشد.";

  const responsibilities = str(form, "responsibilities") || null;
  if (responsibilities && responsibilities.length > 2000) errors.responsibilities = "شرح مسئولیت حداکثر ۲۰۰۰ کاراکتر است.";

  const emailRaw = str(form, "email").toLowerCase();
  const email = emailRaw || null;
  if (email && !EMAIL.test(email)) errors.email = "ایمیل نامعتبر است.";
  if (role === "ADMIN" && !email) errors.email = "برای ورود ادمین به پنل، ایمیل لازم است.";

  const workDays = [...new Set(list(form, "work_days").map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  if (list(form, "work_days").length !== workDays.length) errors.work_days = "روزهای کاری نامعتبر است.";
  if (workDays.length === 0 && !errors.work_days) errors.work_days = "دست‌کم یک روز کاری انتخاب کنید.";

  const times: Record<string, string> = {};
  for (const [key, def] of [["work_start", "08:00"], ["work_end", "16:00"]] as const) {
    const raw = str(form, key) || def;
    const parsed = parseTimeOfDay(raw);
    if (!parsed) errors[key] = "ساعت را به شکل ۰۸:۰۰ وارد کنید.";
    times[key] = parsed ?? def;
  }
  const optionalTime = (key: string): string | null => {
    const raw = str(form, key);
    if (!raw) return null;
    const parsed = parseTimeOfDay(raw);
    if (!parsed) errors[key] = "ساعت را به شکل ۰۸:۰۰ وارد کنید یا خالی بگذارید.";
    return parsed;
  };
  const warmupTime = optionalTime("warmup_time");
  const checkoutTime = optionalTime("checkout_time");
  const middayTime = optionalTime("midday_time");
  if (!errors.work_start && !errors.work_end && times.work_end <= times.work_start) {
    errors.work_end = "ساعت پایان باید بعد از ساعت شروع باشد.";
  }

  const platformIds = [...new Set(list(form, "platform_ids"))];
  if (platformIds.some((p) => !isUuid(p))) errors.platform_ids = "پلتفرم نامعتبر است.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      fullName, avatarUrl, role, jobTitleId, responsibilities, managerId, email,
      workDays: workDays.sort((a, b) => ((a + 1) % 7) - ((b + 1) % 7)),
      workStart: times.work_start, workEnd: times.work_end,
      warmupTime, checkoutTime, middayTime,
      platformIds,
      canSendMedia: bool(form, "can_send_media"),
      canEditCalendar: bool(form, "can_edit_calendar"),
      canBroadcast: bool(form, "can_broadcast"),
    },
  };
}

export function parseTitle(value: string, min = 2, max = 80): string | null {
  const v = value.trim().replace(/\s+/g, " ");
  return v.length >= min && v.length <= max ? v : null;
}
