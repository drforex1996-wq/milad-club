import Link from "next/link";
import { ModuleOff } from "@/components/module-off";
import { Badge, Card, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { addDays, isIsoDate, tehranNow, weekStart } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput, toJalaliString } from "@/lib/jalali";
import { offCalendarRecords, publicationSlots, publicationSummary, pubLabel, PUB_REASONS } from "@/lib/repo/publication";
import { formatJalali, toPersianDigits } from "@/lib/time";

const tone = (s: string | null) => (s === "published" ? "green" : s === "published_late" ? "amber" : s === "not_published" ? "red" : s ? "blue" : "gray") as "green" | "amber" | "red" | "blue" | "gray";

export default async function PublicationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  if (!(await moduleOn("publication_tracking"))) return <><PageHeader title="وضعیت انتشار" /><ModuleOff name="پیگیری انتشار" /></>;
  const sp = await searchParams;
  const today = tehranNow().date;
  const from = isIsoDate(normalizeDateInput(sp.from)) ? normalizeDateInput(sp.from) : weekStart(today);
  const to = isIsoDate(normalizeDateInput(sp.to)) ? normalizeDateInput(sp.to) : addDays(from, 6);
  const db = getDb();
  const [summary, slots, off] = await Promise.all([publicationSummary(db, from, to), publicationSlots(db, from, to), offCalendarRecords(db, from, to)]);
  const unique = new Set(slots.map((s) => s.content_id)).size;
  const done = slots.filter((s) => s.status === "published" || s.status === "published_late").length;
  const eligible = slots.filter((s) => s.status !== "not_planned" && s.status !== "rescheduled").length;
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

  return (
    <>
      <PageHeader title="وضعیت انتشار" description={`${formatJalali(`${from}T12:00:00Z`)} تا ${formatJalali(`${to}T12:00:00Z`)} · آمار بر پایه گزارش ثبت‌شده اعضا`} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <label className="text-sm">از <input name="from" defaultValue={toJalaliString(from)} dir="ltr" className={sel} /></label>
        <label className="text-sm">تا <input name="to" defaultValue={toJalaliString(to)} dir="ltr" className={sel} /></label>
        <button className="rounded-lg bg-brand px-3 py-1.5 text-sm text-white">نمایش</button>
        <Link href={`/publication?from=${addDays(from, -7)}&to=${addDays(to, -7)}`} className="text-sm text-brand">هفته قبل</Link>
        <Link href={`/publication?from=${addDays(from, 7)}&to=${addDays(to, 7)}`} className="text-sm text-brand">هفته بعد</Link>
      </form>

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Card><div className="text-xs text-slate-500">محتوای یکتا</div><div className="text-2xl font-bold">{toPersianDigits(unique)}</div></Card>
        <Card><div className="text-xs text-slate-500">انتشار برنامه‌ریزی‌شده (محتوا × پلتفرم)</div><div className="text-2xl font-bold">{toPersianDigits(slots.length)}</div></Card>
        <Card><div className="text-xs text-slate-500">تحقق تقویم</div><div className="text-2xl font-bold">{eligible ? `${toPersianDigits(Math.round((done / eligible) * 100))}٪` : "—"}</div>
          <div className="text-xs text-slate-500">{toPersianDigits(done)} از {toPersianDigits(eligible)} انتشار واجد شرایط</div></Card>
      </div>

      <div className={`${tableCls.wrap} mb-6`}>
        <table className={tableCls.table}>
          <thead><tr>{["پلتفرم", "برنامه‌ریزی‌شده", "منتشرشده", "با تأخیر", "منتشرنشده", "تغییر برنامه", "بدون برنامه", "گزارش‌نشده", "خارج از تقویم"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {summary.map((s) => (
              <tr key={s.platform_id}>
                <td className={`${tableCls.td} font-medium`}>{s.platform}</td>
                {[s.planned, s.published, s.published_late, s.not_published, s.rescheduled, s.not_planned, s.unreported, s.off_calendar].map((n, i) => (
                  <td key={i} className={`${tableCls.td} ${i === 6 && n ? "font-semibold text-amber-700" : ""}`}>{toPersianDigits(n)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Card title="جزئیات" className="mb-6">
        {slots.length === 0 ? <EmptyState title="انتشاری در این بازه برنامه‌ریزی نشده است." /> : (
          <div className="overflow-x-auto">
            <table className={tableCls.table}>
              <thead><tr>{["تاریخ", "محتوا", "پلتفرم", "مسئول انتشار", "وضعیت", "ثبت‌کننده"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
              <tbody>
                {slots.map((s) => (
                  <tr key={`${s.content_id}-${s.platform_id}`}>
                    <td className={`${tableCls.td} text-xs`}>{formatJalali(`${s.publish_date}T12:00:00Z`)} {s.publish_time && <span className="ltr">{s.publish_time}</span>}</td>
                    <td className={tableCls.td}><Link href={`/calendar/${s.content_id}`} className="hover:text-brand">{s.title}</Link></td>
                    <td className={tableCls.td}>{s.platform}</td>
                    <td className={tableCls.td}>{s.publisher ?? <span className="text-slate-400">مسئولان پلتفرم</span>}</td>
                    <td className={tableCls.td}>
                      <Badge tone={tone(s.status)}>{pubLabel(s.status)}</Badge>
                      {s.reason && <div className="text-xs text-slate-500">{PUB_REASONS.find((r) => r.value === s.reason)?.label}</div>}
                      {s.post_url && <a href={s.post_url} target="_blank" rel="noreferrer" className="block text-xs text-brand">لینک پست</a>}
                    </td>
                    <td className={`${tableCls.td} text-xs`}>{s.reported_by_name ?? "—"}{s.reported_at && <div className="text-slate-500">{formatJalali(s.reported_at, true)}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="انتشارهای خارج از تقویم">
        {off.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
          <ul className="space-y-1 text-sm">{off.map((o) => <li key={o.id}>{formatJalali(`${o.planned_date}T12:00:00Z`)} · {o.platform} · {o.title}{o.post_url && <a href={o.post_url} target="_blank" rel="noreferrer" className="ms-2 text-brand">لینک</a>} <span className="text-xs text-slate-500">({o.reported_by_name})</span></li>)}</ul>
        )}
      </Card>
    </>
  );
}
