"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { parseContentInput, parseTaskInput } from "@/lib/calendar/validation";
import { tehranInstant } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { convertIdeaToContent, convertIdeaToTask, decideIdea, linkIdeaCampaign, type IdeaDecision } from "@/lib/repo/ideas";

const DECISIONS: IdeaDecision[] = ["approve", "reject", "needs_info", "archive"];

export async function decideIdeaAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const decision = String(fd.get("decision") ?? "") as IdeaDecision;
  if (!isUuid(id) || !DECISIONS.includes(decision)) return { ok: false, message: "درخواست نامعتبر است." };
  try {
    await decideIdea(getDb(), id, decision, String(fd.get("note") ?? "").trim() || null, admin.userId);
  } catch (err) {
    return errorState(err, formToRecord(fd));
  }
  revalidatePath(`/ideas/${id}`);
  revalidatePath("/ideas");
  return { ok: true, message: "ثبت شد و به ثبت‌کننده اطلاع داده می‌شود." };
}

export async function linkCampaignAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const campaign = String(fd.get("campaign_id") ?? "");
  if (!isUuid(id) || (campaign && !isUuid(campaign))) return { ok: false, message: "درخواست نامعتبر است." };
  try {
    await linkIdeaCampaign(getDb(), id, campaign || null, admin.userId);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath(`/ideas/${id}`);
  return { ok: true, message: "کمپین ذخیره شد." };
}

export async function ideaToTaskAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const values = formToRecord(fd);
  const parsed = parseTaskInput({ ...values, deadline_date: normalizeDateInput(String(values.deadline_date ?? "")) }, tehranInstant);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  let taskId: string;
  try {
    taskId = await convertIdeaToTask(getDb(), id, parsed.value, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/ideas");
  redirect(`/tasks/${taskId}?created=1`);
}

export async function ideaToContentAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const values = formToRecord(fd);
  const parsed = parseContentInput({ ...values, publish_date: normalizeDateInput(String(values.publish_date ?? "")) }, tehranInstant);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  let contentId: string;
  try {
    contentId = await convertIdeaToContent(getDb(), id, parsed.value, admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/ideas");
  redirect(`/calendar/${contentId}?created=1`);
}
