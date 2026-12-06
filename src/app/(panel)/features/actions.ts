"use server";

import { revalidatePath } from "next/cache";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getFeature } from "@/lib/features/registry";
import { isUuid } from "@/lib/members/validation";
import { deleteAssignment, setFeatureEnabled, upsertAssignment } from "@/lib/repo/features";

export async function toggleFeatureAction(key: string, enabled: boolean, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!getFeature(key)) return { ok: false, message: "قابلیت نامعتبر است." };
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500) || null;
  try {
    await setFeatureEnabled(getDb(), key, enabled, admin.userId, reason);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: enabled ? "فعال شد." : "غیرفعال شد. اطلاعات قبلی حفظ شده است." };
}

export async function addAssignmentAction(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!getFeature(key)) return { ok: false, message: "قابلیت نامعتبر است." };
  const target = String(fd.get("target") ?? "");
  const [type, id] = target.split(":");
  if ((type !== "user" && type !== "job_title") || !isUuid(id)) return { ok: false, message: "عضو یا عنوان شغلی را انتخاب کنید." };
  const enabled = fd.get("enabled") === "on";
  try {
    await upsertAssignment(getDb(), key, { type, id }, enabled, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/features/${key}`);
  revalidatePath("/features");
  return { ok: true, message: "تنظیم ذخیره شد." };
}

export async function removeAssignmentAction(key: string, id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    await deleteAssignment(getDb(), id, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/features/${key}`);
  revalidatePath("/features");
  return { ok: true, message: "تنظیم جداگانه حذف شد؛ مقدار سازمانی اعمال می‌شود." };
}
