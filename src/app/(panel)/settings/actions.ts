"use server";

import { revalidatePath } from "next/cache";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { writeAudit } from "@/lib/repo/audit";
import { createTelegramClient } from "@/lib/telegram/client";
import { registerWebhook } from "@/lib/telegram/setup";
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

export async function registerWebhookAction(_prev: FormState, _fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  let url: string;
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) return { ok: false, message: "TELEGRAM_BOT_TOKEN در Vercel تنظیم نشده است (پس از افزودن، Redeploy لازم است)." };
    url = await registerWebhook(createTelegramClient(token), env.appUrl, process.env.TELEGRAM_WEBHOOK_SECRET?.trim());
  } catch (err) {
    return { ok: false, message: `ثبت Webhook انجام نشد: ${err instanceof Error ? err.message : String(err)}` };
  }
  await writeAudit(getDb(), { actorUserId: admin.userId, actorType: "admin", action: "telegram.webhook_set", entityType: "setting", entityId: "telegram_webhook", next: { url } });
  revalidatePath("/settings");
  return { ok: true, message: "Webhook ربات ثبت شد. حالا /start را در ربات امتحان کنید." };
}
