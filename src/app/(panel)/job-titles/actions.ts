"use server";

import { revalidatePath } from "next/cache";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid, parseTitle } from "@/lib/members/validation";
import { createJobTitle, deleteJobTitle, updateJobTitle } from "@/lib/repo/catalog";

function description(fd: FormData): string | null {
  const d = String(fd.get("description") ?? "").trim();
  return d ? d.slice(0, 500) : null;
}

export async function createJobTitleAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const title = parseTitle(String(fd.get("title") ?? ""));
  if (!title) return { ok: false, message: "عنوان باید بین ۲ تا ۸۰ کاراکتر باشد.", errors: { title: "عنوان نامعتبر است." } };
  try {
    await createJobTitle(getDb(), title, description(fd), admin.userId);
  } catch (err) {
    return errorState(err, { title, description: description(fd) ?? "" });
  }
  revalidatePath("/job-titles");
  return { ok: true, message: `عنوان «${title}» اضافه شد.`, values: { title: "", description: "" } };
}

export async function updateJobTitleAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const title = parseTitle(String(fd.get("title") ?? ""));
  if (!title) return { ok: false, message: "عنوان باید بین ۲ تا ۸۰ کاراکتر باشد." };
  try {
    await updateJobTitle(getDb(), id, { title, description: description(fd), isActive: fd.get("is_active") === "on" }, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/job-titles");
  return { ok: true, message: "ذخیره شد." };
}

export async function deleteJobTitleAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    await deleteJobTitle(getDb(), id, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/job-titles");
  return { ok: true, message: "حذف شد." };
}
