import Link from "next/link";
import { ModuleOff } from "@/components/module-off";
import { Badge, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { isIsoDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput, toJalaliString } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { searchArchive } from "@/lib/repo/archive";
import { listPlatforms } from "@/lib/repo/catalog";
import { campaignOptions, contentTypes } from "@/lib/repo/content";
import { memberOptions } from "@/lib/repo/members";
import { toPersianDigits } from "@/lib/time";

type SP = Record<string, string | undefined>;
const DECISION: Record<string, string> = { approved: "تأیید", changes_requested: "درخواست اصلاح", rejected: "رد", comment: "نظر" };

export default async function ArchivePage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  if (!(await moduleOn("smart_archive"))) return <><PageHeader title="آرشیو محتوا" /><ModuleOff name="آرشیو هوشمند محتوا" /></>;
  const sp = await searchParams;
  const db = getDb();
  const from = normalizeDateInput(sp.from ?? "");
  const to = normalizeDateInput(sp.to ?? "");
  const searched = Object.values(sp).some((v) => v);
  const [types, campaigns, people, platforms, rows] = await Promise.all([
    contentTypes(db), campaignOptions(db), memberOptions(db), listPlatforms(db),
    searched ? searchArchive(db, {
      q: sp.q?.slice(0, 200), from: isIsoDate(from) ? from : undefined, to: isIsoDate(to) ? to : undefined,
      typeId: isUuid(sp.type) ? sp.type : undefined, campaignId: isUuid(sp.campaign) ? sp.campaign : undefined,
      userId: isUuid(sp.person) ? sp.person : undefined, platformId: isUuid(sp.platform) ? sp.platform : undefined,
    }) : Promise.resolve([]),
  ]);
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
  return (
    <>
      <PageHeader title="آرشیو محتوا" description="جست‌وجو در عنوان، سناریو، کپشن، یادداشت نسخه‌ها، بازخورد تأییدها و لینک‌های انتشار. فایل‌ها روی سرور ذخیره نمی‌شوند؛ شناسه تلگرامی فایل‌ها مرجع است و نسخه پشتیبان دائمی و تضمین‌شده فایل نیست." />
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={sp.q} placeholder="متن جست‌وجو" className={`${sel} min-w-56 flex-1`} />
        <input name="from" defaultValue={sp.from} placeholder="از 1405/09/01" dir="ltr" className={`${sel} w-32`} />
        <input name="to" defaultValue={sp.to} placeholder="تا 1405/09/30" dir="ltr" className={`${sel} w-32`} />
        <select name="type" defaultValue={sp.type ?? ""} className={sel} aria-label="نوع محتوا"><option value="">همه انواع</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <select name="person" defaultValue={sp.person ?? ""} className={sel} aria-label="فرد"><option value="">همه افراد</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
        <select name="campaign" defaultValue={sp.campaign ?? ""} className={sel} aria-label="کمپین"><option value="">همه کمپین‌ها</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select name="platform" defaultValue={sp.platform ?? ""} className={sel} aria-label="پلتفرم"><option value="">همه پلتفرم‌ها</option>{platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button className={`${sel} bg-brand text-white`}>جست‌وجو</button>
      </form>
      {!searched ? <EmptyState title="عبارت یا فیلتری برای جست‌وجو انتخاب کنید." /> : rows.length === 0 ? <EmptyState title="نتیجه‌ای پیدا نشد." /> : (
        <>
          <p className="mb-2 text-sm text-slate-500">{toPersianDigits(rows.length)} نتیجه</p>
          <table className={tableCls.table}>
            <thead><tr>{["محتوا", "تاریخ", "نوع / کمپین", "پلتفرم‌ها", "افراد", "نسخه / تأیید", "امتیاز", "فایل", "لینک انتشار"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={tableCls.td}>
                    <Link href={`/calendar/${r.id}`} className="font-medium hover:text-brand">{r.title}</Link>
                    {r.status === "cancelled" && <> <Badge tone="red">لغوشده</Badge></>}
                    {r.snippet && <div className="mt-1 max-w-md text-xs text-slate-500">{r.snippet}</div>}
                  </td>
                  <td className={`${tableCls.td} text-xs`}>{toJalaliString(r.publish_date)}</td>
                  <td className={`${tableCls.td} text-xs`}>{r.content_type ?? "—"}<div>{r.campaign ?? ""}</div></td>
                  <td className={`${tableCls.td} text-xs`}>{r.platforms ?? "—"}</td>
                  <td className={`${tableCls.td} text-xs`}>{r.people ?? "—"}</td>
                  <td className={`${tableCls.td} text-xs`}>{toPersianDigits(r.versions)} / {toPersianDigits(r.approvals)}{r.last_decision && <div>{DECISION[r.last_decision] ?? r.last_decision}</div>}{r.feedback > 0 && <div>{toPersianDigits(r.feedback)} بازخورد</div>}</td>
                  <td className={tableCls.td}>{r.avg_score == null ? "—" : toPersianDigits(r.avg_score)}</td>
                  <td className={tableCls.td}>{r.media_refs ? toPersianDigits(r.media_refs) : "—"}</td>
                  <td className={`${tableCls.td} text-xs`}>{r.post_urls.length ? r.post_urls.map((u) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="block text-brand underline" dir="ltr">{u.replace(/^https?:\/\//, "").slice(0, 32)}</a>) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
