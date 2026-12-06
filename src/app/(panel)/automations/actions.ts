"use server";

import { revalidatePath } from "next/cache";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { isTemplateKey, sanitizeTemplate } from "@/lib/messages/templates";
import { writeAudit } from "@/lib/repo/audit";
import { updateStage } from "@/lib/repo/content";
import { saveTemplate, setAutomationPaused } from "@/lib/repo/notifications";
import { addHoliday, deleteOverride, removeHoliday, updateAlertRule, updateSchedule, upsertOverride } from "@/lib/repo/schedules";
import { parseTimeOfDay } from "@/lib/time";

const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const done = (message = "ذخیره شد.") => { revalidatePath("/automations"); return { ok: true, message } as FormState; };

export async function saveScheduleAction(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const v = formToRecord(fd);
  const time = parseTimeOfDay(String(v.default_time ?? ""));
  if (!time) return { ok: false, message: "ساعت نامعتبر است." };
  const days = list(v.days).map(Number);
  const num = (k: string, min: number, max: number, def: number) => Math.max(min, Math.min(max, Number(v[k] ?? def) || def));
  try {
    await updateSchedule(getDb(), key, {
      defaultTime: time, days: days.length ? days : null, reminderCount: num("reminder_count", 0, 5, 0), reminderIntervalMinutes: num("reminder_interval_minutes", 10, 600, 60),
      catchUpMinutes: num("catch_up_minutes", 5, 720, 180), activeFrom: normalizeDateInput(String(v.active_from ?? "")) || null,
      activeUntil: normalizeDateInput(String(v.active_until ?? "")) || null, isActive: v.is_active === "on",
    }, admin.userId);
  } catch (err) { return errorState(err); }
  return done();
}

export async function saveOverrideAction(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const jt = String(fd.get("job_title_id") ?? "");
  if (!isUuid(jt)) return { ok: false, message: "عنوان شغلی را انتخاب کنید." };
  const raw = String(fd.get("send_time") ?? "").trim();
  const time = raw ? parseTimeOfDay(raw) : null;
  if (raw && !time) return { ok: false, message: "ساعت نامعتبر است." };
  try { await upsertOverride(getDb(), key, jt, time, fd.get("is_active") === "on", admin.userId); } catch (err) { return errorState(err); }
  return done();
}

export async function deleteOverrideAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try { await deleteOverride(getDb(), id, admin.userId); } catch (err) { return errorState(err); }
  return done("حذف شد.");
}

export async function addHolidayAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  try { await addHoliday(getDb(), normalizeDateInput(String(fd.get("date") ?? "")), String(fd.get("title") ?? ""), admin.userId); } catch (err) { return errorState(err); }
  return done("تعطیلی ثبت شد. در این روز پیام‌های اعضا ارسال نمی‌شود.");
}

export async function removeHolidayAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try { await removeHoliday(getDb(), id, admin.userId); } catch (err) { return errorState(err); }
  return done("حذف شد.");
}

export async function saveAlertRuleAction(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const v = formToRecord(fd);
  const qs = parseTimeOfDay(String(v.quiet_start ?? "20:00")), qe = parseTimeOfDay(String(v.quiet_end ?? "08:00"));
  if (!qs || !qe) return { ok: false, message: "ساعت سکوت نامعتبر است." };
  const n = (k: string, min: number, max: number) => Math.max(min, Math.min(max, Number(v[k]) || 0));
  try {
    await updateAlertRule(getDb(), key, {
      level: String(v.level) as "info", recipients: list(v.recipients), threshold_minutes: n("threshold_minutes", 0, 10080),
      repeat_count: n("repeat_count", 0, 5), repeat_interval_minutes: Math.max(30, n("repeat_interval_minutes", 30, 2880)),
      quiet_start: qs, quiet_end: qe, is_active: v.is_active === "on",
    }, admin.userId);
  } catch (err) { return errorState(err); }
  return done();
}

export async function pauseAction(paused: boolean, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  await setAutomationPaused(getDb(), paused, admin.userId);
  revalidatePath("/", "layout");
  return done(paused ? "اتوماسیون متوقف شد. پیام‌های دستی همچنان ارسال می‌شوند." : "اتوماسیون دوباره فعال شد.");
}

export async function saveMessageTemplateAction(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isTemplateKey(key)) return { ok: false, message: "قالب نامعتبر است." };
  const reset = fd.get("reset") === "1";
  const body = sanitizeTemplate(String(fd.get("body") ?? "")).trim();
  if (!reset && (body.length < 1 || body.length > 3500)) return { ok: false, message: "متن قالب باید بین ۱ تا ۳۵۰۰ کاراکتر باشد." };
  try { await saveTemplate(getDb(), key, reset ? null : body, admin.userId); } catch (err) { return errorState(err); }
  return done(reset ? "به متن پیش‌فرض برگشت." : "قالب ذخیره شد.");
}

export async function saveStageAction(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const name = String(fd.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 40) return { ok: false, message: "نام مرحله نامعتبر است." };
  try {
    await updateStage(getDb(), key, { name, sortOrder: Number(fd.get("sort_order")) || 0, isActive: fd.get("is_active") === "on", ownerRole: String(fd.get("owner_role") ?? "") }, admin.userId);
  } catch (err) { return errorState(err); }
  return done();
}

export async function saveLinkRequiredAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const required = fd.get("required") === "on";
  const db = getDb();
  await db.query(`insert into system_settings (key, value, updated_by) values ('publication_link_required', $1::jsonb, $2)
                  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by`, [JSON.stringify(required), admin.userId]);
  await writeAudit(db, { actorUserId: admin.userId, actorType: "admin", action: "settings.update", entityType: "setting", entityId: "publication_link_required", next: required });
  return done();
}
