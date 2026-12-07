"use server";

import { revalidatePath } from "next/cache";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { reassignTask, setCapacity } from "@/lib/repo/workload";
import { toLatinDigits } from "@/lib/time";

export async function capacityAction(userId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(userId)) return { ok: false, message: "شناسه نامعتبر است." };
  const raw = toLatinDigits(String(fd.get("hours") ?? "")).trim();
  const hours = raw === "" ? null : Number(raw);
  if (hours != null && !Number.isFinite(hours)) return { ok: false, message: "عدد معتبر وارد کنید." };
  try {
    await setCapacity(getDb(), userId, hours, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/workload");
  return { ok: true, message: "ذخیره شد." };
}

export async function reassignAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const task = String(fd.get("task_id") ?? "");
  const to = String(fd.get("to_user_id") ?? "");
  if (!isUuid(task) || !isUuid(to)) return { ok: false, message: "وظیفه و عضو مقصد را انتخاب کنید." };
  try {
    await reassignTask(getDb(), task, to, admin.userId, String(fd.get("reason") ?? "").trim().slice(0, 500) || null);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/workload");
  return { ok: true, message: "وظیفه بازتوزیع شد و به هر دو عضو اطلاع داده می‌شود." };
}
