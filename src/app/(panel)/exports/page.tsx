import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { EXPORT_TYPES } from "@/lib/export/datasets";
import { toJalaliString } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { resolvePeriod } from "@/lib/periods";
import { listPlatforms } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import { formatJalali } from "@/lib/time";

export default async function ExportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const { from, to } = resolvePeriod(sp.from ? { range: "custom", from: sp.from, to: sp.to } : { range: "week" });
  const type = EXPORT_TYPES.some((t) => t.value === sp.type) ? sp.type! : "weekly";
  const db = getDb();
  const [people, platforms, campaigns] = await Promise.all([memberOptions(db), listPlatforms(db), db.query<{ id: string; name: string }>(`select id, name from campaigns where deleted_at is null order by created_at desc`)]);
  const extra = new URLSearchParams();
  if (isUuid(sp.user)) extra.set("user", sp.user!);
  if (isUuid(sp.campaign)) extra.set("campaign", sp.campaign!);
  if (isUuid(sp.platform)) extra.set("platform", sp.platform!);
  const q = `type=${type}&from=${from}&to=${to}${extra.size ? `&${extra}` : ""}`;
  const sel = "w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-700 dark:bg-slate-900";
  return (
    <>
      <PageHeader title="خروجی گزارش‌ها" description="Excel و CSV مستقیم دانلود می‌شوند. برای PDF، صفحه چاپ را باز کنید و در پنجره چاپ مرورگر «ذخیره به PDF» را انتخاب کنید." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="انتخاب گزارش">
          <form className="space-y-3">
            <label className="block text-sm">نوع گزارش<select name="type" defaultValue={type} className={sel}>{EXPORT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">از<input name="from" defaultValue={toJalaliString(from)} dir="ltr" className={sel} /></label>
              <label className="block text-sm">تا<input name="to" defaultValue={toJalaliString(to)} dir="ltr" className={sel} /></label>
            </div>
            <label className="block text-sm">عضو (برای عملکرد فردی و تأخیرها)<select name="user" defaultValue={sp.user ?? ""} className={sel}><option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
            <label className="block text-sm">کمپین (برای عملکرد کمپین)<select name="campaign" defaultValue={sp.campaign ?? ""} className={sel}><option value="">—</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="block text-sm">پلتفرم (برای وضعیت انتشار)<select name="platform" defaultValue={sp.platform ?? ""} className={sel}><option value="">همه</option>{platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <button className="rounded-lg bg-brand px-4 py-2 text-sm text-white">آماده‌سازی</button>
          </form>
        </Card>
        <Card title="دانلود">
          <p className="mb-4 text-sm">{EXPORT_TYPES.find((t) => t.value === type)?.label} — {formatJalali(`${from}T12:00:00Z`)} تا {formatJalali(`${to}T12:00:00Z`)}</p>
          <div className="flex flex-wrap gap-2">
            <a href={`/api/export?${q}&format=xlsx`} className="rounded-lg bg-brand px-4 py-2 text-sm text-white">⬇️ Excel</a>
            <a href={`/api/export?${q}&format=csv`} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">⬇️ CSV</a>
            <a href={`/print?${q}`} target="_blank" className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">🖨 PDF / چاپ</a>
          </div>
          <p className="mt-4 text-xs text-slate-500">هر خروجی در تاریخچه فعالیت‌ها ثبت می‌شود. فایل‌ها شامل اطلاعات عملکرد افراد است؛ آن‌ها را محرمانه نگه دارید.</p>
        </Card>
      </div>
    </>
  );
}
