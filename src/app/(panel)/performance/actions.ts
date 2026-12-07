"use server";

import { revalidatePath } from "next/cache";
import { errorState, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { writeAudit } from "@/lib/repo/audit";

export async function addNoteAction(userId: string, from: string, to: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(userId)) return { ok: false, message: "شناسه نامعتبر است." };
  const note = String(fd.get("note") ?? "").trim();
  if (note.length < 2) return { ok: false, message: "متن ارزیابی را بنویسید." };
  try {
    const db = getDb();
    await db.query(`insert into performance_notes (user_id, author_id, note, period_from, period_to) values ($1, $2, $3, $4::date, $5::date)`, [userId, admin.userId, note.slice(0, 4000), from, to]);
    await writeAudit(db, { actorUserId: admin.userId, actorType: "admin", action: "performance.note", entityType: "user", entityId: userId, next: { from, to } });
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/performance/${userId}`);
  return { ok: true, message: "ارزیابی ثبت شد." };
}

export async function compositeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const w = (k: string) => Math.max(0, Math.min(100, Number(fd.get(k)) || 0));
  const value = { enabled: fd.get("enabled") === "on", weights: { on_time: w("on_time"), reporting: w("reporting"), quality: w("quality"), calendar: w("calendar") } };
  const db = getDb();
  await db.query(`update system_settings set value = $1::jsonb, updated_by = $2 where key = 'performance_composite'`, [JSON.stringify(value), admin.userId]);
  await writeAudit(db, { actorUserId: admin.userId, actorType: "admin", action: "settings.update", entityType: "setting", entityId: "performance_composite", next: value });
  revalidatePath("/performance");
  return { ok: true, message: "ذخیره شد." };
}
