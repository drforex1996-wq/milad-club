import Link from "next/link";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { getAttentionItems, getDashboardStats, getOpsStats } from "@/lib/repo/dashboard";
import { tehranNow, weekStart } from "@/lib/dates";
import { listBlockers, listTimeRequests } from "@/lib/repo/tasks";
import { toPersianDigits } from "@/lib/time";
import { BarChart } from "@/components/report-view";
import type { ReportData } from "@/lib/phase4/reports";
import { formatJalali } from "@/lib/time";
import { moduleOn } from "@/lib/auth/guard";
import { workload } from "@/lib/repo/workload";
import { lastHeartbeat } from "@/lib/scheduler/tick";

export default async function DashboardPage() {
  await requireAdmin();
  const db = getDb();
  const today = tehranNow().date;
  const [stats, attention, ops, blockers, requests] = await Promise.all([
    getDashboardStats(db), getAttentionItems(db), getOpsStats(db, today, weekStart(today), new Date().toISOString()),
    listBlockers(db, { status: "open" }), listTimeRequests(db, "pending"),
  ]);
  const trend = (await db.query<{ period_from: string; data: ReportData }>(`select period_from::text, data from weekly_reports order by period_from desc limit 8`)).reverse();
  const [ideasOn, workloadOn] = await Promise.all([moduleOn("idea_bank"), moduleOn("workload_management")]);
  const newIdeas = ideasOn ? (await db.query<{ n: number }>(`select count(*)::int as n from ideas where status = 'new'`))[0].n : null;
  const overloaded = workloadOn ? (await workload(db)).filter((w) => w.state === "over").length : null;
  const beat = await lastHeartbeat(db);
  const schedulerStale = !beat || Date.now() - beat.getTime() > 5 * 60_000;
  const achievement = ops.calendar_planned ? `${toPersianDigits(Math.round((ops.calendar_done / ops.calendar_planned) * 100))}٪` : "—";
  const setupMissing = [
    !env.telegramBotUsername && "TELEGRAM_BOT_USERNAME",
    !env.appUrl && "APP_URL",
  ].filter(Boolean) as string[];

  return (
    <>
      <PageHeader title="داشبورد" description={`وضعیت امروز، ${formatJalali(new Date())}`} />

      {schedulerStale && (
        <div className="mb-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          زمان‌بند {beat ? `از ${formatJalali(beat, true)} اجرا نشده است` : "هنوز هیچ‌بار اجرا نشده است"}؛ پیام‌های صبحگاهی، گزارش‌ها و هشدارها ارسال نمی‌شوند.
          Job مربوط به <code className="ltr mx-1">/api/cron/tick</code> را در cron-job.org بررسی کنید (بخش ۶ راهنمای نصب).
        </div>
      )}

      {setupMissing.length > 0 && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          تنظیمات استقرار کامل نیست. متغیرهای محیطی زیر را در Vercel تنظیم کنید:{" "}
          {setupMissing.map((v) => <code key={v} className="ltr mx-1 rounded bg-amber-100 px-1 dark:bg-amber-900">{v}</code>)}
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="وظایف امروز" value={ops.tasks_today} href="/tasks" />
        <StatCard label="تکمیل‌شده امروز" value={ops.tasks_completed_today} href="/tasks?status=completed" />
        <StatCard label="وظایف معوق" value={ops.tasks_overdue} href="/tasks?status=overdue" tone={ops.tasks_overdue ? "warn" : undefined} />
        <StatCard label="محتواهای امروز" value={ops.content_today} href="/calendar?view=day" />
        <StatCard label="منتشرشده امروز" value={ops.published_today} href="/publication" />
        <StatCard label="منتظر تأیید" value={ops.awaiting_approval} href="/calendar?view=kanban" />
        <StatCard label="گزارش‌های دریافت‌شده" value={ops.reports_received} href="/reports" />
        <StatCard label="گزارش‌های ثبت‌نشده" value={ops.reports_missing} href="/reports?status=pending" tone={ops.reports_missing ? "warn" : undefined} />
        <StatCard label="موانع فعال" value={ops.blockers_open} href="/followups" tone={ops.blockers_open ? "warn" : undefined} />
        <StatCard label="تحقق تقویم (این هفته تا امروز)" value={achievement} href="/publication" />
        {newIdeas != null && <StatCard label="ایده‌های جدید" value={newIdeas} href="/ideas" />}
        {overloaded != null && <StatCard label="اعضای بیش از ظرفیت" value={overloaded} href="/workload" tone={overloaded ? "warn" : undefined} />}
      </div>

      {trend.length > 1 && (
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <Card title="روند تحقق تقویم (هفتگی)"><BarChart max={100} unit="٪" points={trend.map((t) => ({ label: formatJalali(`${t.period_from}T12:00:00Z`).split(" ").slice(0, 2).join(" "), value: t.data.current.content.calendar_achievement }))} /></Card>
          <Card title="روند تحویل به‌موقع (هفتگی)"><BarChart max={100} unit="٪" points={trend.map((t) => ({ label: formatJalali(`${t.period_from}T12:00:00Z`).split(" ").slice(0, 2).join(" "), value: t.data.current.tasks.on_time_rate }))} /></Card>
        </div>
      )}

      <h2 className="mb-3 text-sm font-semibold text-slate-600 dark:text-slate-400">تیم و ربات</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="اعضای فعال" value={stats.active_members} href="/members?status=active" />
        <StatCard label="متصل به ربات" value={stats.linked} href="/members?telegram=linked" />
        <StatCard label="در انتظار اتصال" value={stats.unlinked_active} href="/members?telegram=unlinked" tone={stats.unlinked_active ? "warn" : undefined} />
        <StatCard label="ادمین‌ها" value={stats.admins} href="/members?role=ADMIN" />
        <StatCard label="دعوت‌نامه‌های باز" value={stats.open_invitations} />
        <StatCard label="ربات را مسدود کرده‌اند" value={stats.blocked} tone={stats.blocked ? "warn" : undefined} />
        <StatCard label="قابلیت‌های فعال" value={stats.enabled_features} href="/features" />
        <StatCard label="خطای ربات (۲۴ ساعت)" value={stats.failed_updates_24h} tone={stats.failed_updates_24h ? "warn" : undefined} />
      </div>

      <Card title="مرکز توجه مدیر" className="mt-6">
        {(blockers.length > 0 || requests.length > 0) && (
          <ul className="mb-3 space-y-2 border-b border-slate-100 pb-3 text-sm dark:border-slate-800">
            {blockers.slice(0, 5).map((b) => <li key={b.id} className="flex justify-between gap-2"><span>🚧 {b.user_name}: {b.task ?? b.description ?? "مانع اجرایی"}</span><Link href="/followups" className="text-brand">رسیدگی</Link></li>)}
            {requests.slice(0, 5).map((r) => <li key={r.id} className="flex justify-between gap-2"><span>🕒 درخواست تغییر زمان: {r.user_name}{r.task ? ` — ${r.task}` : ""}</span><Link href="/followups" className="text-brand">بررسی</Link></li>)}
          </ul>
        )}
        {attention.length === 0 && blockers.length === 0 && requests.length === 0 ? (
          <EmptyState title="موردی برای پیگیری نیست." />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {attention.map((a) => (
              <li key={`${a.kind}-${a.id}`} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="font-medium">
                    {a.kind === "failed_update" ? a.title : <Link href={`/members/${a.id}`} className="hover:text-brand">{a.title}</Link>}
                  </div>
                  <div className="truncate text-xs text-slate-500">{a.detail}</div>
                </div>
                <Badge tone={a.kind === "unlinked" ? "amber" : "red"}>
                  {a.kind === "unlinked" ? "اتصال ربات" : a.kind === "blocked" ? "ربات مسدود" : "خطا"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

    </>
  );
}
