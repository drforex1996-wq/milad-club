import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Badge, Card, PageHeader, StatCard, tableCls } from "@/components/ui";
import { usageSummary } from "@/lib/ai/assistant";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { AI_EXAMPLES } from "@/lib/phase5/bot";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { aiConfigAction } from "./actions";
import { AskForm } from "./ask-form";

const PURPOSE: Record<string, string> = { assistant: "دستیار", weekly_analysis: "تحلیل هفتگی", monthly_analysis: "تحلیل ماهانه" };
const STATUS: Record<string, { label: string; tone: "green" | "red" | "amber" | "gray" }> = {
  ok: { label: "موفق", tone: "green" }, error: { label: "خطا", tone: "red" }, refused_limit: { label: "سقف مصرف", tone: "amber" },
  refused_off: { label: "خاموش", tone: "gray" }, not_configured: { label: "بدون کلید API", tone: "gray" },
};

export default async function AiPage() {
  await requireAdmin();
  const [assistantOn, analysisOn] = await Promise.all([moduleOn("ai_assistant"), moduleOn("ai_performance_analysis")]);
  if (!assistantOn && !analysisOn) return <><PageHeader title="دستیار هوشمند" /><ModuleOff name="دستیار مدیریتی هوشمند" /></>;
  const u = await usageSummary(getDb());
  const pctUsed = u.config.monthly_token_budget ? Math.round((u.monthTokens / u.config.monthly_token_budget) * 100) : null;
  return (
    <>
      <PageHeader title="دستیار هوشمند" description="پاسخ‌ها فقط بر پایه داده‌های واقعی سیستم و با بازه زمانی مشخص است. فقط داده‌های تجمیعی و حداقلی (بدون تلفن، ایمیل، شناسه تلگرام و بودجه) به سرویس ارسال می‌شود. دستیار هیچ تغییری اعمال نمی‌کند و درباره استخدام، اخراج یا تنبیه افراد نظر نمی‌دهد." />
      {!u.configured && (
        <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          کلید API تنظیم نشده است؛ هیچ درخواستی به سرویس هوش مصنوعی ارسال نمی‌شود. متغیر محیطی <code dir="ltr">ANTHROPIC_API_KEY</code> را در Vercel اضافه و پروژه را دوباره مستقر کنید.
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="توکن مصرفی این ماه" value={toPersianDigits(u.monthTokens.toLocaleString("en-US"))} />
        <StatCard label="بودجه ماهانه (توکن)" value={toPersianDigits(u.config.monthly_token_budget.toLocaleString("en-US"))} />
        <StatCard label="درصد مصرف" value={pctUsed == null ? "—" : `${toPersianDigits(pctUsed)}٪`} tone={pctUsed != null && pctUsed >= 80 ? "warn" : undefined} />
        <StatCard label="سقف پرسش روزانه هر مدیر" value={toPersianDigits(u.config.daily_questions_per_admin)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {assistantOn && <Card title="پرسش از دستیار"><AskForm examples={AI_EXAMPLES} /></Card>}
        <Card title="تنظیمات مصرف">
          <ActionForm action={aiConfigAction} className="grid gap-3 md:grid-cols-2">
            <TextField name="model" label="مدل" dir="ltr" defaultValue={u.config.model} />
            <TextField name="max_output_tokens" label="حداکثر طول پاسخ (توکن)" dir="ltr" defaultValue={String(u.config.max_output_tokens)} />
            <TextField name="daily_questions_per_admin" label="سقف پرسش روزانه هر مدیر" dir="ltr" defaultValue={String(u.config.daily_questions_per_admin)} />
            <TextField name="monthly_token_budget" label="بودجه ماهانه (توکن ورودی + خروجی)" dir="ltr" defaultValue={String(u.config.monthly_token_budget)} />
            <div className="md:col-span-2"><SubmitButton>ذخیره</SubmitButton></div>
          </ActionForm>
          <p className="mt-3 text-xs text-slate-500">سقف‌ها پیش از هر درخواست بررسی می‌شوند. تحلیل هوشمند گزارش هفتگی {analysisOn ? "فعال" : "غیرفعال"} است.</p>
        </Card>
      </div>
      <Card title="سابقه مصرف" className="mt-6">
        <table className={tableCls.table}>
          <thead><tr>{["زمان", "کاربر", "نوع", "وضعیت", "توکن ورودی / خروجی", "سؤال یا خطا"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {u.recent.map((r, i) => (
              <tr key={i}>
                <td className={`${tableCls.td} text-xs`}>{formatJalali(r.created_at, true)}</td>
                <td className={tableCls.td}>{r.user ?? "سیستم"}</td>
                <td className={tableCls.td}>{PURPOSE[r.purpose] ?? r.purpose}</td>
                <td className={tableCls.td}><Badge tone={STATUS[r.status]?.tone ?? "gray"}>{STATUS[r.status]?.label ?? r.status}</Badge></td>
                <td className={tableCls.td}>{toPersianDigits(r.input_tokens)} / {toPersianDigits(r.output_tokens)}</td>
                <td className={`${tableCls.td} max-w-md text-xs`}>{r.error ?? r.question ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
