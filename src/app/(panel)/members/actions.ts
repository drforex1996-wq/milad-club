"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, formToRecord, type FormState } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth/session";
import { hashPassword, passwordProblem } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { isUuid, parseMemberInput } from "@/lib/members/validation";
import { inviteLink, issueInvitation, revokeInvitations } from "@/lib/repo/invitations";
import { createMember, deleteMember, setMemberStatus, setPassword, unlinkTelegram, updateMember } from "@/lib/repo/members";
import { getSettings } from "@/lib/repo/settings";

function reasonOf(fd: FormData): string | null {
  const r = String(fd.get("reason") ?? "").trim();
  return r ? r.slice(0, 500) : null;
}

export async function createMemberAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const values = formToRecord(fd);
  delete values.password;
  const parsed = parseMemberInput(values);
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };

  const password = String(fd.get("password") ?? "");
  if (password && parsed.value.role === "ADMIN") {
    const problem = passwordProblem(password);
    if (problem) return { ok: false, message: problem, errors: { password: problem }, values };
  }

  let id: string;
  try {
    const db = getDb();
    id = await createMember(db, parsed.value, admin.userId);
    if (password && parsed.value.role === "ADMIN") await setPassword(db, id, await hashPassword(password), admin.userId);
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/", "layout");
  redirect(`/members/${id}?created=1`);
}

export async function updateMemberAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const values = formToRecord(fd);
  const parsed = parseMemberInput(values, { selfId: id });
  if (!parsed.ok) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors: parsed.errors, values };
  try {
    await updateMember(getDb(), id, parsed.value, admin.userId, reasonOf(fd));
  } catch (err) {
    return errorState(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "تغییرات ذخیره شد.", values };
}

export async function setStatusAction(id: string, status: "active" | "inactive", _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    await setMemberStatus(getDb(), id, status, admin.userId, reasonOf(fd));
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: status === "inactive" ? "عضو غیرفعال شد. پیام‌ها و دسترسی‌های او متوقف شد." : "عضو دوباره فعال شد." };
}

export async function deleteMemberAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const reason = reasonOf(fd);
  if (!reason) return { ok: false, message: "دلیل حذف را بنویسید." };
  try {
    await deleteMember(getDb(), id, admin.userId, reason);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/", "layout");
  redirect("/members?deleted=1");
}

export async function issueInviteAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const bot = env.telegramBotUsername;
  if (!bot) return { ok: false, message: "متغیر محیطی TELEGRAM_BOT_USERNAME تنظیم نشده است." };
  try {
    const db = getDb();
    const { invitation_ttl_hours } = await getSettings(db);
    const { token, expiresAt } = await issueInvitation(db, id, invitation_ttl_hours, admin.userId);
    revalidatePath(`/members/${id}`);
    return {
      ok: true,
      message: "لینک دعوت ساخته شد. این لینک فقط یک بار نمایش داده می‌شود و فقط یک بار قابل استفاده است.",
      data: { link: inviteLink(bot, token), expiresAt: expiresAt.toISOString() },
    };
  } catch (err) {
    return errorState(err);
  }
}

export async function revokeInvitesAction(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  try {
    const n = await revokeInvitations(getDb(), id, admin.userId);
    revalidatePath(`/members/${id}`);
    return { ok: true, message: n ? "دعوت‌نامه‌های باز باطل شد." : "دعوت‌نامه بازی وجود نداشت." };
  } catch (err) {
    return errorState(err);
  }
}

export async function unlinkAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const reason = reasonOf(fd);
  if (!reason) return { ok: false, message: "دلیل قطع اتصال را بنویسید." };
  try {
    await unlinkTelegram(getDb(), id, admin.userId, reason);
  } catch (err) {
    return errorState(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "اتصال تلگرام قطع شد. برای اتصال دوباره، دعوت‌نامه جدید بسازید." };
}

export async function setPasswordAction(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  if (!isUuid(id)) return { ok: false, message: "شناسه نامعتبر است." };
  const password = String(fd.get("password") ?? "");
  const confirm = String(fd.get("password_confirm") ?? "");
  const problem = passwordProblem(password);
  if (problem) return { ok: false, message: problem };
  if (password !== confirm) return { ok: false, message: "تکرار رمز عبور یکسان نیست." };
  try {
    await setPassword(getDb(), id, await hashPassword(password), admin.userId);
  } catch (err) {
    return errorState(err);
  }
  if (id === admin.userId) redirect("/login");
  return { ok: true, message: "رمز عبور تنظیم شد و نشست‌های قبلی این ادمین بسته شد." };
}
