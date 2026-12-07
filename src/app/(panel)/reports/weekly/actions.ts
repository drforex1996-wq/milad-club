"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { isIsoDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { buildReport, storeWeekly } from "@/lib/phase4/reports";
import { writeAudit } from "@/lib/repo/audit";

export async function generateWeeklyAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const from = normalizeDateInput(String(fd.get("from") ?? ""));
  const to = normalizeDateInput(String(fd.get("to") ?? ""));
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) return { ok: false, message: "بازه نامعتبر است." };
  let id: string;
  try {
    const db = getDb();
    id = await storeWeekly(db, await buildReport(db, "weekly", from, to, new Date()), admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/reports/weekly");
  redirect(`/reports/weekly/${id}`);
}

export async function weeklySettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const len = Math.max(1, Math.min(14, Number(fd.get("length_days")) || 6));
  const ids = fd.getAll("admin_ids").map(String).filter(isUuid);
  const db = getDb();
  await db.query(`update system_settings set value = $1::jsonb, updated_by = $2 where key = 'weekly_report_period'`, [JSON.stringify({ length_days: len }), admin.userId]);
  await db.query(`update system_settings set value = $1::jsonb, updated_by = $2 where key = 'weekly_report_admin_ids'`, [JSON.stringify(ids), admin.userId]);
  await writeAudit(db, { actorUserId: admin.userId, actorType: "admin", action: "settings.update", entityType: "setting", entityId: "weekly_report", next: { length_days: len, admin_ids: ids } });
  revalidatePath("/reports/weekly");
  return { ok: true, message: "ذخیره شد. ساعت و روز ارسال در صفحه اتوماسیون‌ها تنظیم می‌شود." };
}
