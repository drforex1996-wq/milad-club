"use server";

import { revalidatePath } from "next/cache";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid, parseTitle } from "@/lib/members/validation";
import { createPlatform, updatePlatform } from "@/lib/repo/catalog";

export async function createPlatformAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const name = parseTitle(String(fd.get("name") ?? ""), 2, 60);
  const key = String(fd.get("key") ?? "").trim().toLowerCase();
  const errors: Record<string, string> = {};
  if (!name) errors.name = "نام باید بین ۲ تا ۶۰ کاراکتر باشد.";
  if (!/^[a-z0-9_]{2,32}$/.test(key)) errors.key = "فقط حروف کوچک انگلیسی، عدد و _ (۲ تا ۳۲ کاراکتر).";
  if (Object.keys(errors).length) return { ok: false, message: "لطفاً خطاها را برطرف کنید.", errors, values: { name: name ?? "", key } };
  try {
    await createPlatform(getDb(), key, name!, admin.userId);
  } catch (err) {
    return errorState(err, { name: name!, key });
  }
  revalidatePath("/platforms");
  return { ok: true, message: `پلتفرم «${name}» اضافه شد.`, values: { name: "", key: "" } };
}

export async function updatePlatformAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const name = parseTitle(String(fd.get("name") ?? ""), 2, 60);
  const sortOrder = Number(fd.get("sort_order"));
  if (!name) return { ok: false, message: "نام باید بین ۲ تا ۶۰ کاراکتر باشد." };
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) return { ok: false, message: "ترتیب نمایش باید عدد صحیح باشد." };
  try {
    await updatePlatform(getDb(), id, { name, isActive: fd.get("is_active") === "on", sortOrder }, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/platforms");
  return { ok: true, message: "ذخیره شد." };
}
