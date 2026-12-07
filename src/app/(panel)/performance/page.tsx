import Link from "next/link";
import { ActionForm, Checkbox, SubmitButton, TextField } from "@/components/form";
import { Card, PageHeader, tableCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { toJalaliString } from "@/lib/jalali";
import { compositeScore, computePeriod } from "@/lib/kpi/period";
import { PRESETS, resolvePeriod } from "@/lib/periods";
import { formatJalali } from "@/lib/time";
import { compositeAction } from "./actions";

const n = (v: number | null) => (v === null ? "—" : v.toLocaleString("fa-IR"));
const pc = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("fa-IR")}٪`);

export default async function PerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const { from, to, range } = resolvePeriod(sp);
  const db = getDb();
  const [k, [cfg]] = await Promise.all([
    computePeriod(db, from, to),
    db.query<{ value: { enabled: boolean; weights: Record<string, number> } }>(`select value from system_settings where key = 'performance_composite'`),
  ]);
  const composite = cfg?.value ?? { enabled: false, weights: {} };
  return (
    <>
      <PageHeader title="عملکرد اعضا" description={`${formatJalali(`${from}T12:00:00Z`)} تا ${formatJalali(`${to}T12:00:00Z`)}`} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-700">
          {PRESETS.filter((p) => p.value !== "custom").map((p) => <Link key={p.value} href={`/performance?range=${p.value}`} className={`px-3 py-1.5 ${range === p.value ? "bg-brand text-white" : "bg-white dark:bg-slate-900"}`}>{p.label}</Link>)}
        </div>
        <input type="hidden" name="range" value="custom" />
        <input name="from" defaultValue={toJalaliString(from)} dir="ltr" className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900" aria-label="از" />
        <input name="to" defaultValue={toJalaliString(to)} dir="ltr" className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900" aria-label="تا" />
        <button className="rounded-lg bg-brand px-3 py-1.5 text-sm text-white">نمایش</button>
      </form>
      <div className={`${tableCls.wrap} mb-6`}>
        <table className={tableCls.table}>
          <thead><tr>{["عضو", "عنوان شغلی", "وظایف", "به‌موقع", "محتوا", "تأییدشده", "اصلاح", "کیفیت", "گزارش روزانه", "مشارکت", "موانع", "تأخیر قابل انتساب", ...(composite.enabled ? ["امتیاز ترکیبی"] : [])].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {k.members.map((m) => (
              <tr key={m.user_id}>
                <td className={tableCls.td}><Link href={`/performance/${m.user_id}?range=custom&from=${from}&to=${to}`} className="font-medium hover:text-brand">{m.name}</Link></td>
                <td className={tableCls.td}>{m.job_title ?? "—"}</td>
                <td className={tableCls.td}>{n(m.tasks_completed)}/{n(m.tasks_assigned)}</td>
                <td className={tableCls.td}>{pc(m.on_time_rate)}</td>
                <td className={tableCls.td}>{n(m.content_produced)}</td>
                <td className={tableCls.td}>{n(m.content_approved)}</td>
                <td className={tableCls.td}>{n(m.corrections)}</td>
                <td className={tableCls.td}>{n(m.avg_quality)}</td>
                <td className={tableCls.td}>{pc(m.reporting_rate)}</td>
                <td className={tableCls.td}>{pc(m.participation_rate)}</td>
                <td className={tableCls.td}>{n(m.blockers)}</td>
                <td className={tableCls.td}>{n(m.attributable_delays)}</td>
                {composite.enabled && <td className={tableCls.td}>{n(compositeScore(m, k.content.calendar_achievement, composite.weights))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="تعریف شاخص‌ها">
          <ul className="space-y-1 text-sm text-slate-600 dark:text-slate-400">
            <li>• به‌موقع = وظایف تکمیل‌شده تا ددلاین ÷ وظایف سررسیدشده (لغوشده‌ها حذف می‌شوند).</li>
            <li>• کیفیت = میانگین امتیازهای معتبر محتواهای فرد بر اساس سهم مشارکت؛ بدون امتیاز = «—» نه صفر.</li>
            <li>• گزارش روزانه = گزارش‌های پایان روز ثبت‌شده ÷ گزارش‌های مورد انتظار.</li>
            <li>• مشارکت = پیام‌های صبحگاهی تأییدشده ÷ پیام‌های ارسال‌شده.</li>
            <li>• تأخیر قابل انتساب = تأخیرهایی که مانع خارجی (تأیید، وابستگی، فنی، منابع) نداشته‌اند.</li>
            <li>• تقسیم بر صفر «—» نمایش داده می‌شود. این شاخص‌ها به‌تنهایی مبنای تصمیم استخدامی نیستند.</li>
          </ul>
        </Card>
        <Card title="امتیاز عملکرد ترکیبی (اختیاری)">
          <ActionForm action={compositeAction} className="space-y-3">
            <Checkbox name="enabled" label="نمایش امتیاز ترکیبی" defaultChecked={composite.enabled} />
            <div className="grid grid-cols-4 gap-2">
              <TextField name="on_time" label="وزن به‌موقع" dir="ltr" defaultValue={String(composite.weights.on_time ?? 30)} />
              <TextField name="reporting" label="وزن گزارش" dir="ltr" defaultValue={String(composite.weights.reporting ?? 20)} />
              <TextField name="quality" label="وزن کیفیت" dir="ltr" defaultValue={String(composite.weights.quality ?? 30)} />
              <TextField name="calendar" label="وزن تقویم" dir="ltr" defaultValue={String(composite.weights.calendar ?? 20)} />
            </div>
            <p className="text-xs text-slate-500">میانگین وزنی بخش‌هایی که داده دارند؛ بخش بدون داده حذف می‌شود (نه صفر).</p>
            <SubmitButton variant="secondary">ذخیره</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
