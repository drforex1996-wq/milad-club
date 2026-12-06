"use server";

import { revalidatePath } from "next/cache";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { tehranInstant } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { broadcast, cancelJob, enqueueText, retryAllFailed, retryJob, type Audience } from "@/lib/repo/notifications";
import { parseTimeOfDay } from "@/lib/time";

export async function sendMessageAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const target = String(fd.get("audience") ?? "");
  const text = String(fd.get("text") ?? "");
  let audience: Audience;
  if (target === "all") audience = { type: "all_members" };
  else if (target === "admins") audience = { type: "all_admins" };
  else if (target.startsWith("jt:") && isUuid(target.slice(3))) audience = { type: "job_title", id: target.slice(3) };
  else {
    const ids = fd.getAll("user_ids").map(String).filter(isUuid);
    if (!ids.length) return { ok: false, message: "گیرندگان را انتخاب کنید.", values: { text } };
    audience = { type: "users", ids };
  }
  let runAt: Date | undefined;
  const d = normalizeDateInput(String(fd.get("date") ?? ""));
  if (d) {
    const t = parseTimeOfDay(String(fd.get("time") ?? "") || "09:00");
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, message: "زمان ارسال نامعتبر است.", values: { text } };
    runAt = tehranInstant(d, t);
  }
  try {
    const n = await broadcast(getDb(), audience, text, admin.userId, runAt);
    revalidatePath("/notifications");
    return { ok: true, message: `پیام برای ${n.toLocaleString("fa-IR")} نفر ${runAt ? "زمان‌بندی" : "در صف ارسال قرار"} شد.` };
  } catch (err) {
    return errorState(err, { text });
  }
}

export async function testMessageAction(_prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try {
    const ok = await enqueueText(getDb(), admin.userId, "🧪 پیام آزمایشی Milad Club — ارسال از پنل مدیریت با موفقیت انجام شد.", `test:${admin.userId}:${Date.now()}`, { kind: "test", createdBy: admin.userId });
    revalidatePath("/notifications");
    return ok ? { ok: true, message: "پیام آزمایشی در صف قرار گرفت و در اجرای بعدی زمان‌بند (حداکثر یک دقیقه) ارسال می‌شود." } : { ok: false, message: "ارسال نشد." };
  } catch (err) {
    return errorState(err);
  }
}

export async function retryJobAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try { await retryJob(getDb(), id, admin.userId); } catch (err) { return errorState(err); }
  revalidatePath("/notifications");
  return { ok: true, message: "دوباره در صف قرار گرفت." };
}

export async function cancelJobAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try { await cancelJob(getDb(), id, admin.userId); } catch (err) { return errorState(err); }
  revalidatePath("/notifications");
  return { ok: true, message: "متوقف شد." };
}

export async function retryAllAction(_prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  const n = await retryAllFailed(getDb(), admin.userId);
  revalidatePath("/notifications");
  return { ok: true, message: `${n.toLocaleString("fa-IR")} پیام دوباره در صف قرار گرفت.` };
}
