"use server";

import { revalidatePath } from "next/cache";
import { type FormState } from "@/lib/actions";
import { askAssistant } from "@/lib/ai/assistant";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { writeAudit } from "@/lib/repo/audit";
import { toLatinDigits } from "@/lib/time";

export async function askAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const q = String(fd.get("question") ?? "").trim();
  if (q.length < 3) return { ok: false, message: "سؤال را بنویسید." };
  const r = await askAssistant(getDb(), admin.userId, q);
  revalidatePath("/ai");
  return r.ok ? { ok: true, data: { answer: r.text, question: q } } : { ok: false, message: r.message, values: { question: q } };
}

export async function aiConfigAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const num = (k: string) => Number(toLatinDigits(String(fd.get(k) ?? "")).replace(/[,\s]/g, ""));
  const value = {
    model: String(fd.get("model") ?? "").trim().slice(0, 80),
    max_output_tokens: num("max_output_tokens"),
    daily_questions_per_admin: num("daily_questions_per_admin"),
    monthly_token_budget: num("monthly_token_budget"),
  };
  const errors: Record<string, string> = {};
  if (!/^[a-z0-9][a-z0-9.\-]{2,79}$/i.test(value.model)) errors.model = "نام مدل نامعتبر است.";
  if (!Number.isInteger(value.max_output_tokens) || value.max_output_tokens < 100 || value.max_output_tokens > 4000) errors.max_output_tokens = "بین ۱۰۰ تا ۴۰۰۰.";
  if (!Number.isInteger(value.daily_questions_per_admin) || value.daily_questions_per_admin < 0 || value.daily_questions_per_admin > 500) errors.daily_questions_per_admin = "بین ۰ تا ۵۰۰.";
  if (!Number.isInteger(value.monthly_token_budget) || value.monthly_token_budget < 0) errors.monthly_token_budget = "عدد صحیح نامنفی.";
  if (Object.keys(errors).length) return { ok: false, message: "لطفاً خطاهای فرم را برطرف کنید.", errors };
  const db = getDb();
  await db.query(`update system_settings set value = $1::jsonb, updated_by = $2 where key = 'ai_config'`, [JSON.stringify(value), admin.userId]);
  await writeAudit(db, { actorUserId: admin.userId, actorType: "admin", action: "settings.update", entityType: "setting", entityId: "ai_config", next: value });
  revalidatePath("/ai");
  return { ok: true, message: "ذخیره شد." };
}
