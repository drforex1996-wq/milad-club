import Link from "next/link";
import { EmptyState, PageHeader, tableCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listAudit } from "@/lib/repo/audit";
import { formatJalali, toPersianDigits } from "@/lib/time";

const PAGE = 50;

const ACTION_GROUPS: [string, string][] = [
  ["", "همه"], ["member.", "اعضا"], ["telegram.", "تلگرام"], ["invitation.", "دعوت‌نامه"],
  ["feature.", "قابلیت‌ها"], ["settings.", "تنظیمات"], ["auth.", "ورود"], ["job_title.", "عناوین شغلی"], ["platform.", "پلتفرم‌ها"],
];

const ACTOR: Record<string, string> = { admin: "ادمین", member: "عضو", system: "سیستم", bot: "ربات" };

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-slate-400">—</span>;
  return <pre className="ltr max-w-xs overflow-x-auto whitespace-pre-wrap break-all text-start text-[11px] leading-4">{JSON.stringify(value, null, 1)}</pre>;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const action = ACTION_GROUPS.some(([k]) => k === sp.action) ? sp.action : "";
  const entity = sp.entity && /^[A-Za-z0-9_-]{1,64}$/.test(sp.entity) ? sp.entity : undefined;
  const rows = await listAudit(getDb(), { action, entityId: entity, limit: PAGE + 1, offset: (page - 1) * PAGE });
  const hasNext = rows.length > PAGE;
  const href = (p: number, a = action) => `/audit?${new URLSearchParams({ ...(a ? { action: a } : {}), ...(entity ? { entity } : {}), page: String(p) })}`;

  return (
    <>
      <PageHeader title="تاریخچه فعالیت‌ها" description="سوابق قابل ویرایش یا حذف نیستند." />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {ACTION_GROUPS.map(([k, label]) => (
          <Link key={k} href={href(1, k)} className={`rounded-full px-3 py-1 ${k === action ? "bg-brand text-white" : "bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300"}`}>{label}</Link>
        ))}
        {entity && <Link href="/audit" className="rounded-full bg-amber-100 px-3 py-1 text-amber-900">فیلتر روی یک مورد · حذف فیلتر</Link>}
      </div>
      {rows.length === 0 ? <EmptyState title="سابقه‌ای پیدا نشد." /> : (
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead>
              <tr>
                <th className={tableCls.th}>زمان</th>
                <th className={tableCls.th}>انجام‌دهنده</th>
                <th className={tableCls.th}>عملیات</th>
                <th className={tableCls.th}>مقدار قبلی</th>
                <th className={tableCls.th}>مقدار جدید</th>
                <th className={tableCls.th}>دلیل</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, PAGE).map((r) => (
                <tr key={r.id}>
                  <td className={`${tableCls.td} whitespace-nowrap text-xs text-slate-500`}>{formatJalali(r.created_at, true)}</td>
                  <td className={tableCls.td}>{r.actor_name ?? ACTOR[r.actor_type]}</td>
                  <td className={tableCls.td}>
                    <code className="ltr text-xs">{r.action}</code>
                    {r.entity_type === "user" && r.entity_id && <div><Link href={`/members/${r.entity_id}`} className="text-xs text-brand hover:underline">مشاهده عضو</Link></div>}
                    {r.entity_type !== "user" && r.entity_id && <div className="ltr text-xs text-slate-500">{r.entity_id}</div>}
                  </td>
                  <td className={tableCls.td}><Json value={r.previous_value} /></td>
                  <td className={tableCls.td}><Json value={r.new_value} /></td>
                  <td className={`${tableCls.td} text-xs`}>{r.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav className="mt-4 flex justify-center gap-4 text-sm">
        {page > 1 && <Link href={href(page - 1)} className="text-brand hover:underline">جدیدتر</Link>}
        <span>صفحه {toPersianDigits(page)}</span>
        {hasNext && <Link href={href(page + 1)} className="text-brand hover:underline">قدیمی‌تر</Link>}
      </nav>
    </>
  );
}
