import Link from "next/link";
import { Badge, ButtonLink, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { listJobTitles } from "@/lib/repo/catalog";
import { listMembers, type MemberFilters } from "@/lib/repo/members";
import { formatJalali, toPersianDigits } from "@/lib/time";

const PAGE_SIZE = 50;

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function MembersPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const sp = await searchParams;
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const filters: MemberFilters = {
    q: one(sp.q).slice(0, 100) || undefined,
    status: one(sp.status) === "active" || one(sp.status) === "inactive" ? (one(sp.status) as MemberFilters["status"]) : undefined,
    role: one(sp.role) === "ADMIN" || one(sp.role) === "TEAM_MEMBER" ? (one(sp.role) as MemberFilters["role"]) : undefined,
    jobTitleId: isUuid(one(sp.job_title)) ? one(sp.job_title) : undefined,
    telegram: one(sp.telegram) === "linked" || one(sp.telegram) === "unlinked" ? (one(sp.telegram) as MemberFilters["telegram"]) : undefined,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  };
  const db = getDb();
  const [{ rows, total }, jobTitles] = await Promise.all([listMembers(db, filters), listJobTitles(db)]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (p: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (k !== "page" && one(v)) params.set(k, one(v));
    params.set("page", String(p));
    return `?${params}`;
  };
  const selectCls = "rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-700 dark:bg-slate-900";

  return (
    <>
      <PageHeader
        title="اعضای تیم"
        description={`${toPersianDigits(total)} عضو`}
        actions={<ButtonLink href="/members/new">+ عضو جدید</ButtonLink>}
      />

      {one(sp.deleted) && <div className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">عضو حذف شد. سوابق او حفظ شده است.</div>}

      <form className="mb-4 flex flex-wrap items-end gap-2" role="search">
        <input name="q" defaultValue={filters.q} placeholder="جست‌وجوی نام، نام کاربری یا ایمیل" className={`${selectCls} min-w-56 flex-1`} />
        <select name="status" defaultValue={filters.status ?? ""} className={selectCls} aria-label="وضعیت">
          <option value="">همه وضعیت‌ها</option>
          <option value="active">فعال</option>
          <option value="inactive">غیرفعال</option>
        </select>
        <select name="role" defaultValue={filters.role ?? ""} className={selectCls} aria-label="نقش">
          <option value="">همه نقش‌ها</option>
          <option value="ADMIN">ادمین</option>
          <option value="TEAM_MEMBER">عضو تیم</option>
        </select>
        <select name="job_title" defaultValue={filters.jobTitleId ?? ""} className={selectCls} aria-label="عنوان شغلی">
          <option value="">همه عناوین</option>
          {jobTitles.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
        </select>
        <select name="telegram" defaultValue={filters.telegram ?? ""} className={selectCls} aria-label="اتصال ربات">
          <option value="">اتصال ربات: همه</option>
          <option value="linked">متصل</option>
          <option value="unlinked">متصل نشده</option>
        </select>
        <button className="rounded-lg bg-brand px-4 py-2 text-sm text-white">فیلتر</button>
        <Link href="/members" className="px-2 py-2 text-sm text-slate-500 hover:underline">پاک کردن</Link>
      </form>

      {rows.length === 0 ? (
        <EmptyState title="عضوی پیدا نشد.">
          {total === 0 && !filters.q ? <Link className="text-brand underline" href="/members/new">اولین عضو را اضافه کنید.</Link> : "فیلترها را تغییر دهید."}
        </EmptyState>
      ) : (
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead>
              <tr>
                <th className={tableCls.th}>نام</th>
                <th className={tableCls.th}>عنوان شغلی</th>
                <th className={tableCls.th}>نقش</th>
                <th className={tableCls.th}>ربات تلگرام</th>
                <th className={tableCls.th}>وضعیت</th>
                <th className={tableCls.th}>آخرین فعالیت</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className={tableCls.td}><Link href={`/members/${m.id}`} className="font-medium hover:text-brand">{m.full_name}</Link></td>
                  <td className={tableCls.td}>{m.job_title ?? <span className="text-slate-400">—</span>}</td>
                  <td className={tableCls.td}>{m.role === "ADMIN" ? <Badge tone="blue">ادمین</Badge> : "عضو تیم"}</td>
                  <td className={tableCls.td}>
                    {m.telegram_linked
                      ? m.telegram_blocked ? <Badge tone="red">مسدود کرده</Badge>
                        : <span className="ltr text-slate-600 dark:text-slate-400">{m.telegram_username ? `@${m.telegram_username}` : "متصل"}</span>
                      : <Badge tone="amber">متصل نشده</Badge>}
                  </td>
                  <td className={tableCls.td}>{m.status === "active" ? <Badge tone="green">فعال</Badge> : <Badge>غیرفعال</Badge>}</td>
                  <td className={`${tableCls.td} text-slate-500`}>{formatJalali(m.last_activity_at, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-center gap-3 text-sm" aria-label="صفحه‌بندی">
          {page > 1 && <Link href={qs(page - 1)} className="text-brand hover:underline">قبلی</Link>}
          <span>صفحه {toPersianDigits(page)} از {toPersianDigits(pages)}</span>
          {page < pages && <Link href={qs(page + 1)} className="text-brand hover:underline">بعدی</Link>}
        </nav>
      )}
    </>
  );
}
