import Link from "next/link";
import { ActionForm, MultiSelect, SubmitButton, TextField } from "@/components/form";
import { Card, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { tehranNow } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { toJalaliString } from "@/lib/jalali";
import { weeklyPeriod } from "@/lib/phase4/reports";
import { formatJalali } from "@/lib/time";
import { generateWeeklyAction, weeklySettingsAction } from "./actions";

export default async function WeeklyReportsPage() {
  await requireAdmin();
  const db = getDb();
  const [weekly, monthly, admins, period, recipients] = await Promise.all([
    db.query<{ id: string; period_from: string; period_to: string; generated_at: string }>(`select id, period_from::text, period_to::text, generated_at from weekly_reports order by period_from desc limit 30`),
    db.query<{ id: string; jalali_year: number; jalali_month: number; generated_at: string }>(`select id, jalali_year, jalali_month, generated_at from monthly_reports order by jalali_year desc, jalali_month desc limit 12`),
    db.query<{ id: string; full_name: string }>(`select id, full_name from users where role = 'ADMIN' and status = 'active' and deleted_at is null order by full_name`),
    db.query<{ value: { length_days: number } }>(`select value from system_settings where key = 'weekly_report_period'`),
    db.query<{ value: string[] }>(`select value from system_settings where key = 'weekly_report_admin_ids'`),
  ]);
  const suggested = await weeklyPeriod(db, tehranNow().date);
  return (
    <>
      <PageHeader title="گزارش‌های مدیریتی" description="گزارش هفتگی هر جمعه ساعت ۹ (قابل تغییر در اتوماسیون‌ها) برای ادمین‌های منتخب ارسال و اینجا نگه‌داری می‌شود." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="گزارش‌های هفتگی" className="lg:col-span-2">
          {weekly.length === 0 ? <EmptyState title="هنوز گزارشی تهیه نشده است." /> : (
            <table className={tableCls.table}>
              <thead><tr>{["بازه", "تهیه", ""].map((h, i) => <th key={i} className={tableCls.th}>{h}</th>)}</tr></thead>
              <tbody>{weekly.map((w) => (
                <tr key={w.id}><td className={tableCls.td}>{formatJalali(`${w.period_from}T12:00:00Z`)} تا {formatJalali(`${w.period_to}T12:00:00Z`)}</td>
                  <td className={`${tableCls.td} text-xs`}>{formatJalali(w.generated_at, true)}</td>
                  <td className={tableCls.td}><Link href={`/reports/weekly/${w.id}`} className="text-brand">مشاهده</Link></td></tr>
              ))}</tbody>
            </table>
          )}
          {monthly.length > 0 && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-semibold">گزارش‌های ماهانه</h3>
              <ul className="space-y-1 text-sm">{monthly.map((m) => <li key={m.id}><Link href={`/reports/monthly/${m.id}`} className="text-brand">{m.jalali_year}/{String(m.jalali_month).padStart(2, "0")}</Link></li>)}</ul>
            </div>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="تهیه گزارش برای بازه دلخواه">
            <ActionForm action={generateWeeklyAction} className="space-y-3">
              <TextField name="from" label="از" dir="ltr" defaultValue={toJalaliString(suggested.from)} />
              <TextField name="to" label="تا" dir="ltr" defaultValue={toJalaliString(suggested.to)} />
              <SubmitButton>تهیه گزارش</SubmitButton>
            </ActionForm>
          </Card>
          <Card title="تنظیمات گزارش هفتگی">
            <ActionForm action={weeklySettingsAction} className="space-y-3">
              <TextField name="length_days" label="طول بازه (روز، تا روز قبل از ارسال)" dir="ltr" defaultValue={String(period[0]?.value?.length_days ?? 6)} />
              <MultiSelect name="admin_ids" label="ادمین‌های گیرنده" hint="خالی = همه ادمین‌ها" options={admins.map((a) => ({ value: a.id, label: a.full_name }))} defaultValues={recipients[0]?.value ?? []} />
              <SubmitButton variant="secondary">ذخیره</SubmitButton>
            </ActionForm>
            <p className="mt-2 text-xs text-slate-500">پیش‌فرض: ارسال جمعه، بازه شنبه تا پایان پنجشنبه (۶ روز).</p>
          </Card>
        </div>
      </div>
    </>
  );
}
