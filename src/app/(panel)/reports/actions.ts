"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { QUESTION_TYPES, type QuestionType } from "@/lib/reports/engine";
import { correctAnswer, deleteTemplate, saveQuestions, saveTemplate, type QuestionInput } from "@/lib/repo/reports";
import { parseTimeOfDay } from "@/lib/time";

function list(v: string | string[] | undefined): string[] {
  return v === undefined ? [] : (Array.isArray(v) ? v : [v]).filter(Boolean);
}

export async function saveTemplateAction(id: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const v = formToRecord(fd);
  const title = String(v.title ?? "").trim();
  if (title.length < 2 || title.length > 120) return { ok: false, message: "عنوان فرم باید بین ۲ تا ۱۲۰ کاراکتر باشد.", values: v };
  const sendTimeRaw = String(v.send_time ?? "").trim();
  const sendTime = sendTimeRaw ? parseTimeOfDay(sendTimeRaw) : null;
  if (sendTimeRaw && !sendTime) return { ok: false, message: "ساعت ارسال نامعتبر است.", values: v };
  const days = list(v.days).map(Number).filter((d) => d >= 0 && d <= 6);
  const destination = ["admins", "manager", "both"].includes(String(v.destination)) ? (String(v.destination) as "admins") : "admins";
  const reminderCount = Math.max(0, Math.min(5, Number(v.reminder_count ?? 1) || 0));
  const interval = Math.max(10, Math.min(600, Number(v.reminder_interval_minutes ?? 60) || 60));
  const jobTitleIds = list(v.job_title_ids).filter(isUuid);
  const userIds = list(v.user_ids).filter(isUuid);
  let newId: string;
  try {
    newId = await saveTemplate(getDb(), id, {
      title, description: String(v.description ?? "").trim() || null, jobTitleIds, userIds, days: days.length ? days : null,
      sendTime, reminderCount, reminderIntervalMinutes: interval, destination, isActive: v.is_active === "on",
    }, admin.userId);
  } catch (err) {
    return errorState(err, v);
  }
  revalidatePath("/reports/templates");
  if (!id) redirect(`/reports/templates/${newId}`);
  return { ok: true, message: "ذخیره شد.", values: v };
}

export async function saveQuestionsAction(templateId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(templateId)) return { ok: false, message: "شناسه نامعتبر است." };
  let raw: unknown;
  try { raw = JSON.parse(String(fd.get("questions") ?? "[]")); } catch { return { ok: false, message: "داده سؤال‌ها نامعتبر است." }; }
  if (!Array.isArray(raw) || raw.length > 40) return { ok: false, message: "حداکثر ۴۰ سؤال مجاز است." };
  const questions: QuestionInput[] = [];
  for (const [i, q] of raw.entries()) {
    const o = q as Record<string, unknown>;
    const key = String(o.key ?? "").trim();
    const text = String(o.text ?? "").trim();
    const type = String(o.type) as QuestionType;
    if (!/^[a-z0-9_]{1,48}$/.test(key)) return { ok: false, message: `کلید سؤال ${i + 1} فقط می‌تواند حروف کوچک انگلیسی، عدد و _ باشد.` };
    if (text.length < 2 || text.length > 500) return { ok: false, message: `متن سؤال ${i + 1} نامعتبر است.` };
    if (!QUESTION_TYPES.some((t) => t.value === type)) return { ok: false, message: `نوع سؤال ${i + 1} نامعتبر است.` };
    const options = (Array.isArray(o.options) ? o.options : []).map((x) => ({ value: String((x as Record<string, unknown>).value ?? "").trim().slice(0, 40), label: String((x as Record<string, unknown>).label ?? "").trim().slice(0, 60) }))
      .filter((x) => x.value && x.label);
    if (new Set(options.map((x) => x.value)).size !== options.length) return { ok: false, message: `گزینه‌های سؤال ${i + 1} تکراری‌اند.` };
    const rules = (Array.isArray(o.rules) ? o.rules : []).map((x) => ({ when: String((x as Record<string, unknown>).when ?? "").trim(), goto: String((x as Record<string, unknown>).goto ?? "").trim() }))
      .filter((x) => x.when && x.goto);
    questions.push({ key, text, type, required: !!o.required, options, rules, allowOther: !!o.allowOther });
  }
  try {
    await saveQuestions(getDb(), templateId, questions, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/reports/templates/${templateId}`);
  return { ok: true, message: "سؤال‌ها ذخیره شد." };
}

export async function deleteTemplateAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try {
    await deleteTemplate(getDb(), id, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/reports/templates");
  redirect("/reports/templates");
}

export async function correctAnswerAction(reportId: string, key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(reportId)) return { ok: false, message: "شناسه نامعتبر است." };
  const rawValue = String(fd.get("value") ?? "").trim();
  if (!rawValue) return { ok: false, message: "مقدار جدید را وارد کنید." };
  const value = /^-?\d+(\.\d+)?$/.test(rawValue) ? Number(rawValue) : rawValue;
  try {
    await correctAnswer(getDb(), reportId, key, value, admin.userId, String(fd.get("reason") ?? ""));
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/reports");
  return { ok: true, message: "اصلاح شد و در تاریخچه ثبت شد." };
}
