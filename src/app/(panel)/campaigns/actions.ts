"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { createCampaign, deleteCampaign, parseCampaignInput, updateCampaign } from "@/lib/repo/campaigns";

function parse(fd: FormData) {
  const values = formToRecord(fd);
  return { values, parsed: parseCampaignInput({ ...values, start_date: normalizeDateInput(String(values.start_date ?? "")), end_date: normalizeDateInput(String(values.end_date ?? "")) }) };
}

export async function createCampaignAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const { values, parsed } = parse(fd);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  let id: string;
  try {
    id = await createCampaign(getDb(), parsed.value, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${id}`);
}

export async function updateCampaignAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const { values, parsed } = parse(fd);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  try {
    await updateCampaign(getDb(), id, parsed.value, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath(`/campaigns/${id}`);
  return { ok: true, message: "کمپین ذخیره شد." };
}

export async function deleteCampaignAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    await deleteCampaign(getDb(), id, admin.userId, String(fd.get("reason") ?? ""));
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/campaigns");
  redirect("/campaigns");
}
