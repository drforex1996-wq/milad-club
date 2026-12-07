"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { parseTaskInput, TASK_STATUSES, type TaskStatus } from "@/lib/calendar/validation";
import { tehranInstant } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { createTask, decideTimeRequest, deleteTask, setTaskStatus, updateTask } from "@/lib/repo/tasks";
import { resolveBlocker } from "@/lib/repo/tasks";
import { parseTimeOfDay } from "@/lib/time";

function parse(fd: FormData, selfId?: string) {
  const values = formToRecord(fd);
  const normalized = {
    ...values,
    deadline_date: normalizeDateInput(String(values.deadline_date ?? "")),
    start_date: normalizeDateInput(String(values.start_date ?? "")),
    recurrence_until: normalizeDateInput(String(values.recurrence_until ?? "")),
  };
  return { values, parsed: parseTaskInput(normalized, tehranInstant, selfId) };
}

export async function createTaskAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const { values, parsed } = parse(fd);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  let id: string;
  try {
    id = await createTask(getDb(), parsed.value, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/tasks");
  redirect(`/tasks/${id}?created=1`);
}

export async function updateTaskAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const { values, parsed } = parse(fd, id);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  try {
    await updateTask(getDb(), id, parsed.value, admin.userId, String(fd.get("reason") ?? "").trim() || null);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${id}`);
  return { ok: true, message: "ذخیره شد.", values };
}

export async function quickStatusAction(id: string, status: TaskStatus, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id) || !TASK_STATUSES.some((s) => s.value === status)) return { ok: false, message: "داده نامعتبر است." };
  try {
    await setTaskStatus(getDb(), id, status, { userId: admin.userId, isAdmin: true });
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${id}`);
  return { ok: true, message: "وضعیت تغییر کرد." };
}

export async function deleteTaskAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const reason = String(fd.get("reason") ?? "").trim();
  if (!reason) return { ok: false, message: "دلیل حذف را بنویسید." };
  try {
    await deleteTask(getDb(), id, admin.userId, reason);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/tasks");
  redirect("/tasks");
}

export async function decideTimeRequestAction(id: string, approve: boolean, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  let deadline: string | null = null;
  const d = normalizeDateInput(String(fd.get("deadline_date") ?? ""));
  if (approve && d) {
    const t = parseTimeOfDay(String(fd.get("deadline_time") ?? "") || "18:00");
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, message: "ددلاین جدید نامعتبر است." };
    deadline = tehranInstant(d, t).toISOString();
  }
  try {
    await decideTimeRequest(getDb(), id, approve, admin.userId, String(fd.get("note") ?? "").trim() || null, deadline);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/followups");
  return { ok: true, message: approve ? "تأیید شد و به عضو اطلاع داده شد." : "رد شد و به عضو اطلاع داده شد." };
}

export async function resolveBlockerAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    await resolveBlocker(getDb(), id, admin.userId, String(fd.get("resolution") ?? "").trim() || null);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/followups");
  return { ok: true, message: "مانع رفع شد و به عضو اطلاع داده شد." };
}
