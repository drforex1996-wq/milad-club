"use server";

import { revalidatePath } from "next/cache";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { addComment, decide, saveReminderSettings, type Decision } from "@/lib/repo/approval";
import { setGroupActive, retryRecipient } from "@/lib/repo/media";
import { saveCriterion, scoreContent, setContributors } from "@/lib/repo/quality";
import { parseTimeOfDay } from "@/lib/time";

export async function decideAction(versionId: string, decision: Decision | "comment", _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(versionId)) return { ok: false, message: "شناسه نامعتبر است." };
  const comment = String(fd.get("comment") ?? "").trim() || null;
  try {
    if (decision === "comment") await addComment(getDb(), versionId, admin.userId, comment ?? "");
    else await decide(getDb(), versionId, admin.userId, decision, comment);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/approvals");
  revalidatePath("/calendar", "layout");
  return { ok: true, message: decision === "approved" ? "تأیید شد؛ مسئول انتشار مطلع شد." : decision === "comment" ? "نظر ارسال شد." : "ثبت شد و تولیدکننده مطلع شد." };
}

export async function saveApprovalSettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const v = formToRecord(fd);
  const n = (k: string, d: number) => { const x = Number(v[k]); return Number.isFinite(x) ? Math.round(x) : d; };
  const ws = parseTimeOfDay(String(v.window_start ?? "")), we = parseTimeOfDay(String(v.window_end ?? ""));
  if (!ws || !we) return { ok: false, message: "ساعات مجاز نامعتبر است." };
  const ids = (Array.isArray(v.approval_admin_ids) ? v.approval_admin_ids : v.approval_admin_ids ? [v.approval_admin_ids] : []).filter(isUuid);
  try {
    await saveReminderSettings(getDb(), {
      first_after_minutes: n("first_after_minutes", 60), interval_minutes: n("interval_minutes", 120), max_count: n("max_count", 3),
      window_start: ws, window_end: we, escalate_after_minutes: n("escalate_after_minutes", 480), stop_after_hours: n("stop_after_hours", 72),
    }, ids, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/approvals");
  return { ok: true, message: "تنظیمات ذخیره شد." };
}

export async function scoreAction(contentId: string, versionId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(contentId)) return { ok: false, message: "شناسه نامعتبر است." };
  const v = formToRecord(fd);
  const criteria: Record<string, number> = {};
  for (const [k, val] of Object.entries(v)) if (k.startsWith("c_") && String(val).trim()) criteria[k.slice(2)] = Number(val);
  const overall = String(v.overall ?? "").trim() ? Number(v.overall) : undefined;
  try {
    const s = await scoreContent(getDb(), contentId, versionId && isUuid(versionId) ? versionId : null, admin.userId,
      Object.keys(criteria).length ? { criteria } : { overall }, String(v.comment ?? "").trim() || null);
    revalidatePath(`/calendar/${contentId}`);
    return { ok: true, message: `امتیاز ${s.toLocaleString("fa-IR")} ثبت شد.` };
  } catch (err) {
    return errorState(err);
  }
}

export async function contributorsAction(contentId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const users = fd.getAll("user_id").map(String), roles = fd.getAll("role").map(String), shares = fd.getAll("share").map(Number);
  const rows = users.map((u, i) => ({ userId: u, role: roles[i], share: shares[i] })).filter((r) => isUuid(r.userId) && r.share > 0);
  try {
    await setContributors(getDb(), contentId, rows, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/calendar/${contentId}`);
  return { ok: true, message: "سهم مشارکت ذخیره شد." };
}

export async function criterionAction(id: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  try {
    await saveCriterion(getDb(), id, {
      key: String(fd.get("key") ?? "").trim(), name: String(fd.get("name") ?? ""), weight: Number(fd.get("weight")),
      isActive: fd.get("is_active") === "on", sortOrder: Number(fd.get("sort_order")) || 0,
    }, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/quality");
  return { ok: true, message: "ذخیره شد." };
}

export async function groupAction(id: string, active: boolean, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try { await setGroupActive(getDb(), id, active, admin.userId); } catch (err) { return errorState(err); }
  revalidatePath("/media");
  return { ok: true, message: active ? "گروه برای ارسال مجاز شد." : "گروه غیرفعال شد." };
}

export async function retryRecipientAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  try { await retryRecipient(getDb(), id, admin.userId); } catch (err) { return errorState(err); }
  revalidatePath("/media");
  return { ok: true, message: "دوباره در صف قرار گرفت." };
}
