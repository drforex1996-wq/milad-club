"use server";

import { revalidatePath } from "next/cache";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { updateSettings, validateSettings, type Settings } from "@/lib/repo/settings";
import { toLatinDigits } from "@/lib/time";

export async function saveSettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const values = formToRecord(fd);
  const s = (k: string) => String(values[k] ?? "").trim();
  const input: Partial<Settings> = {
    org_name: s("org_name"),
    product_name: s("product_name"),
    panel_name: s("panel_name"),
    bot_display_name: s("bot_display_name"),
    invitation_ttl_hours: Number(toLatinDigits(s("invitation_ttl_hours"))),
    logo_url: s("logo_url") || null,
    brand_colors: { primary: s("color_primary"), secondary: s("color_secondary"), dark: s("color_dark"), accent: s("color_accent") },
  };
  const errors = validateSettings(input);
  if (Object.keys(errors).length) {
    const mapped: Record<string, string> = {};
    for (const [k, v] of Object.entries(errors)) mapped[k.startsWith("brand_colors.") ? `color_${k.split(".")[1]}` : k] = v;
    return { ok: false, message: "لطفاً خطاها را برطرف کنید.", errors: mapped, values };
  }
  try {
    await updateSettings(getDb(), input, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "تنظیمات ذخیره شد.", values };
}
