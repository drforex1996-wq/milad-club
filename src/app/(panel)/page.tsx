import Link from "next/link";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { getAttentionItems, getDashboardStats } from "@/lib/repo/dashboard";
import { formatJalali } from "@/lib/time";

export default async function DashboardPage() {
  await requireAdmin();
  const db = getDb();
  const [stats, attention] = await Promise.all([getDashboardStats(db), getAttentionItems(db)]);
  const setupMissing = [
    !env.telegramBotUsername && "TELEGRAM_BOT_USERNAME",
    !env.appUrl && "APP_URL",
  ].filter(Boolean) as string[];

  return (
    <>
      <PageHeader title="داشبورد" description={`وضعیت امروز، ${formatJalali(new Date())}`} />

      {setupMissing.length > 0 && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          تنظیمات استقرار کامل نیست. متغیرهای محیطی زیر را در Vercel تنظیم کنید:{" "}
          {setupMissing.map((v) => <code key={v} className="ltr mx-1 rounded bg-amber-100 px-1 dark:bg-amber-900">{v}</code>)}
        </div>
      )}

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

      <Card title="موارد نیازمند توجه" className="mt-6">
        {attention.length === 0 ? (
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

      <p className="mt-6 text-xs text-slate-500">
        شاخص‌های عملیاتی (وظایف، محتوا، گزارش‌ها و انتشار) با راه‌اندازی فاز ۲ به این صفحه اضافه می‌شوند.
      </p>
    </>
  );
}
