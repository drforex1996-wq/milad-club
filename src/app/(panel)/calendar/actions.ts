"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { parseContentInput } from "@/lib/calendar/validation";
import { isIsoDate, tehranInstant } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { commitImport, previewImport, type ImportPreview } from "@/lib/repo/calendar-import";
import { completeStage, createContent, deleteContent, moveContent, setContentStatus, setStage, updateContent } from "@/lib/repo/content";
import { PUB_STATUSES, recordPublication } from "@/lib/repo/publication";

function parse(fd: FormData) {
  const values = formToRecord(fd);
  const normalized = { ...values, publish_date: normalizeDateInput(String(values.publish_date ?? "")), deadline_date: normalizeDateInput(String(values.deadline_date ?? "")) };
  return { values, parsed: parseContentInput(normalized, tehranInstant) };
}

export async function createContentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const { values, parsed } = parse(fd);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  let id: string;
  try {
    id = await createContent(getDb(), parsed.value, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/calendar");
  redirect(`/calendar/${id}?created=1`);
}

export async function updateContentAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const { values, parsed } = parse(fd);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  try {
    await updateContent(getDb(), id, parsed.value, admin.userId, String(fd.get("reason") ?? "").trim() || null);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/calendar");
  revalidatePath(`/calendar/${id}`);
  return { ok: true, message: "ذخیره شد.", values };
}

export async function moveContentAction(id: string, date: string): Promise<{ ok: boolean; message?: string }> {
  const admin = await requireAdmin();
  if (!isUuid(id) || !isIsoDate(date)) return { ok: false, message: "داده نامعتبر است." };
  try {
    await moveContent(getDb(), id, date, admin.userId);
    revalidatePath("/calendar");
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err instanceof DomainError ? err.message : "جابه‌جایی انجام نشد." };
  }
}

export async function setStageAction(id: string, stage: string): Promise<{ ok: boolean; message?: string }> {
  const admin = await requireAdmin();
  if (!isUuid(id) || !/^[a-z0-9_]{2,32}$/.test(stage)) return { ok: false, message: "داده نامعتبر است." };
  try {
    await setStage(getDb(), id, stage, admin.userId, "تغییر از تخته کانبان");
    revalidatePath("/calendar");
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err instanceof DomainError ? err.message : "تغییر مرحله انجام نشد." };
  }
}

export async function completeStageAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    const url = String(fd.get("output_url") ?? "").trim() || null;
    if (url && !/^https?:\/\/\S+$/.test(url)) return { ok: false, message: "لینک خروجی نامعتبر است." };
    const { next } = await completeStage(getDb(), id, { userId: admin.userId, isAdmin: true }, String(fd.get("note") ?? "").trim() || null, url);
    revalidatePath(`/calendar/${id}`);
    return { ok: true, message: next ? "مرحله تکمیل شد و مسئول مرحله بعد مطلع شد." : "این آخرین مرحله بود." };
  } catch (err) {
    return errorState(err);
  }
}

export async function changeStageAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  try {
    await setStage(getDb(), id, String(fd.get("stage") ?? ""), admin.userId, String(fd.get("reason") ?? "").trim() || null);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/calendar/${id}`);
  return { ok: true, message: "مرحله تغییر کرد." };
}

export async function recordPublicationAction(id: string, platformId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id) || !isUuid(platformId)) return { ok: false, message: "شناسه نامعتبر است." };
  const status = String(fd.get("status") ?? "");
  if (!PUB_STATUSES.some((s) => s.value === status)) return { ok: false, message: "وضعیت را انتخاب کنید." };
  try {
    await recordPublication(getDb(), {
      contentId: id, platformId, status: status as never, reason: String(fd.get("reason") ?? "") || null,
      reasonText: String(fd.get("reason_text") ?? "").trim() || null, postUrl: String(fd.get("post_url") ?? "").trim() || null,
    }, { userId: admin.userId, isAdmin: true });
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/calendar/${id}`);
  revalidatePath("/publication");
  return { ok: true, message: "وضعیت انتشار ثبت شد." };
}

export async function cancelContentAction(id: string, cancel: boolean, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  try {
    await setContentStatus(getDb(), id, cancel ? "cancelled" : "active", admin.userId, String(fd.get("reason") ?? "").trim() || null);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/calendar/${id}`);
  return { ok: true, message: cancel ? "محتوا لغو شد." : "محتوا دوباره فعال شد." };
}

export async function deleteContentAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const reason = String(fd.get("reason") ?? "").trim();
  if (!reason) return { ok: false, message: "دلیل حذف را بنویسید." };
  try {
    await deleteContent(getDb(), id, admin.userId, reason);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/calendar");
  redirect("/calendar");
}

export type ImportState = (FormState & { preview?: ImportPreview; csv?: string; created?: number }) | null;

async function readCsv(fd: FormData): Promise<string> {
  const file = fd.get("file");
  if (file && typeof file === "object" && "text" in file && (file as File).size > 0) {
    if ((file as File).size > 2_000_000) throw new DomainError("حجم فایل حداکثر ۲ مگابایت است.");
    return (file as File).text();
  }
  return String(fd.get("csv") ?? "");
}

export async function importAction(_prev: ImportState, fd: FormData): Promise<ImportState> {
  const admin = await requireAdmin();
  try {
    const csv = await readCsv(fd);
    if (!csv.trim()) return { ok: false, message: "فایل یا متن CSV را وارد کنید." };
    if (fd.get("commit") === "1") {
      const { created, preview } = await commitImport(getDb(), csv, admin.userId);
      revalidatePath("/calendar");
      return { ok: true, message: `${created.toLocaleString("fa-IR")} محتوا وارد شد.`, preview, created };
    }
    const preview = await previewImport(getDb(), csv);
    return { ok: true, preview, csv };
  } catch (err) {
    return errorState(err) as ImportState;
  }
}
