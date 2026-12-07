import Link from "next/link";
import { ActionForm, MultiSelect, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import { Badge, Card, EmptyState, PageHeader, StatCard, tableCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { listJobTitles } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import { jobCounts, listJobs } from "@/lib/repo/notifications";
import { formatJalali } from "@/lib/time";
import { cancelJobAction, retryAllAction, retryJobAction, sendMessageAction, testMessageAction } from "./actions";

const STATUS: Record<string, [string, "green" | "red" | "amber" | "gray" | "blue"]> = {
  pending: ["در انتظار", "amber"], processing: ["در حال ارسال", "blue"], sent: ["ارسال‌شده", "green"],
  failed: ["ناموفق", "red"], cancelled: ["متوقف", "gray"], skipped: ["ردشده", "gray"],
};

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const status = sp.status && sp.status in STATUS ? sp.status : undefined;
  const db = getDb();
  const [counts, jobs, titles, people] = await Promise.all([
    jobCounts(db), listJobs(db, { status, kind: sp.kind || undefined, limit: 51, offset: (page - 1) * 50 }), listJobTitles(db), memberOptions(db),
  ]);
  return (
    <>
      <PageHeader title="مرکز پیام‌ها" description="همه پیام‌های خودکار و دستی ربات، با وضعیت هر گیرنده. «ارسال‌شده» یعنی تلگرام پیام را پذیرفته، نه لزوماً اینکه کاربر آن را دیده است." />
      {!env.cronSecret && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          زمان‌بند فعال نیست: متغیر <code className="ltr">CRON_SECRET</code> را تنظیم و آدرس <code className="ltr">/api/cron/tick</code> را هر دقیقه فراخوانی کنید (راهنمای استقرار).
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-6">
        {Object.entries(STATUS).map(([k, [label]]) => <StatCard key={k} label={`${label} (۷ روز)`} value={counts[k] ?? 0} href={`/notifications?status=${k}`} tone={k === "failed" && counts[k] ? "warn" : undefined} />)}
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card title="ارسال پیام" className="lg:col-span-2">
          <ActionForm action={sendMessageAction} className="space-y-3">
            <SelectField name="audience" label="گیرندگان" defaultValue="all" options={[
              { value: "all", label: "همه اعضای فعال" }, { value: "admins", label: "همه ادمین‌ها" },
              ...titles.map((t) => ({ value: `jt:${t.id}`, label: `عنوان شغلی: ${t.title}` })), { value: "users", label: "افراد منتخب (از فهرست زیر)" },
            ]} />
            <MultiSelect name="user_ids" label="افراد منتخب" options={people.map((p) => ({ value: p.id, label: p.full_name }))} defaultValues={[]} />
            <TextArea name="text" label="متن پیام" rows={4} />
            <div className="grid grid-cols-2 gap-3">
              <TextField name="date" label="تاریخ ارسال (خالی = همین حالا)" dir="ltr" placeholder="1405/09/16" />
              <TextField name="time" label="ساعت" dir="ltr" placeholder="09:00" />
            </div>
            <p className="text-xs text-slate-500">فقط اعضای فعال و متصل به ربات پیام می‌گیرند. ارسال با سرعت مجاز تلگرام انجام می‌شود.</p>
            <SubmitButton>ارسال</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="ابزارها">
          <ActionForm action={testMessageAction} className="mb-3"><SubmitButton variant="secondary">ارسال پیام آزمایشی به خودم</SubmitButton></ActionForm>
          <ActionForm action={retryAllAction} confirm="همه پیام‌های ناموفق هفت روز اخیر دوباره ارسال شوند؟"><SubmitButton variant="secondary">ارسال مجدد همه ناموفق‌ها</SubmitButton></ActionForm>
          <p className="mt-3 text-xs text-slate-500">پیام‌هایی که به دلیل مسدود بودن ربات ناموفق شده‌اند، دوباره ارسال نمی‌شوند.</p>
        </Card>
      </div>

      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link href="/notifications" className={`rounded-full px-3 py-1 ${!status ? "bg-brand text-white" : "bg-white dark:bg-slate-900"}`}>همه</Link>
        {Object.entries(STATUS).map(([k, [label]]) => <Link key={k} href={`/notifications?status=${k}`} className={`rounded-full px-3 py-1 ${status === k ? "bg-brand text-white" : "bg-white dark:bg-slate-900"}`}>{label}</Link>)}
      </div>
      {jobs.length === 0 ? <EmptyState title="پیامی ثبت نشده است." /> : (
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead><tr>{["زمان", "نوع", "گیرنده", "وضعیت", "تلاش", "جزئیات", ""].map((h, i) => <th key={i} className={tableCls.th}>{h}</th>)}</tr></thead>
            <tbody>
              {jobs.slice(0, 50).map((j) => (
                <tr key={j.id}>
                  <td className={`${tableCls.td} whitespace-nowrap text-xs`}>{formatJalali(j.run_at, true)}{j.sent_at && <div className="text-slate-500">ارسال: {formatJalali(j.sent_at, true)}</div>}</td>
                  <td className={tableCls.td}><code className="ltr text-xs">{j.kind}</code>{j.created_by_name && <div className="text-xs text-slate-500">توسط {j.created_by_name}</div>}</td>
                  <td className={tableCls.td}>{j.user_name ?? "—"}</td>
                  <td className={tableCls.td}><Badge tone={STATUS[j.status][1]}>{STATUS[j.status][0]}</Badge></td>
                  <td className={tableCls.td}>{j.attempts.toLocaleString("fa-IR")}</td>
                  <td className={`${tableCls.td} max-w-xs text-xs`}>
                    {j.last_error && <div className="ltr truncate text-start text-red-700" title={j.last_error}>{j.last_error}</div>}
                    {j.skip_reason && <div className="text-slate-500">{j.skip_reason}</div>}
                    {j.preview && <div className="truncate text-slate-500" title={j.preview}>{j.preview.replace(/<[^>]+>/g, "")}</div>}
                  </td>
                  <td className={tableCls.td}>
                    {["failed", "skipped", "cancelled"].includes(j.status) && <ActionForm action={retryJobAction.bind(null, j.id)}><button className="text-xs text-brand">ارسال مجدد</button></ActionForm>}
                    {j.status === "pending" && <ActionForm action={cancelJobAction.bind(null, j.id)}><button className="text-xs text-accent">توقف</button></ActionForm>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav className="mt-4 flex justify-center gap-4 text-sm">
        {page > 1 && <Link href={`/notifications?${new URLSearchParams({ ...(status ? { status } : {}), page: String(page - 1) })}`} className="text-brand">جدیدتر</Link>}
        {jobs.length > 50 && <Link href={`/notifications?${new URLSearchParams({ ...(status ? { status } : {}), page: String(page + 1) })}`} className="text-brand">قدیمی‌تر</Link>}
      </nav>
    </>
  );
}
