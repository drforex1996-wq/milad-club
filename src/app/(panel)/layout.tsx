import type { ReactNode } from "react";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isImplemented } from "@/lib/features/registry";
import { listFeatures } from "@/lib/repo/features";
import { getSettings } from "@/lib/repo/settings";
import { logoutAction } from "./actions";
import { Nav, type NavItem } from "./nav";

/**
 * Sidebar entries. An operational module appears only when its feature is
 * on (organisation level) and its pages exist in the deployed phase.
 * The feature control center, settings and audit log are always available.
 */
const NAV: (NavItem & { features?: string[] })[] = [
  { href: "/", label: "داشبورد", icon: "🏠" },
  { href: "/members", label: "اعضای تیم", icon: "👥", features: ["team_management"] },
  { href: "/calendar", label: "تقویم محتوایی", icon: "📅", features: ["content_calendar"] },
  { href: "/tasks", label: "وظایف", icon: "🎯", features: ["task_management"] },
  { href: "/reports", label: "گزارش‌های روزانه", icon: "📋", features: ["interactive_reporting", "daily_checkout", "midday_check"] },
  { href: "/publication", label: "وضعیت انتشار", icon: "📢", features: ["publication_tracking"] },
  { href: "/approvals", label: "تأیید محتوا", icon: "✅", features: ["content_approval"] },
  { href: "/media", label: "توزیع رسانه", icon: "📤", features: ["smart_media_distribution"] },
  { href: "/quality", label: "امتیاز کیفیت", icon: "⭐", features: ["quality_scoring"] },
  { href: "/followups", label: "موانع و پیگیری‌ها", icon: "⚠️", features: ["task_management", "delay_alerts"] },
  { href: "/campaigns", label: "کمپین‌ها", icon: "🎯", features: ["campaign_management"] },
  { href: "/workload", label: "ظرفیت کاری", icon: "⚖️", features: ["workload_management"] },
  { href: "/ideas", label: "بانک ایده", icon: "💡", features: ["idea_bank"] },
  { href: "/archive", label: "آرشیو محتوا", icon: "🗄️", features: ["smart_archive"] },
  { href: "/performance", label: "عملکرد اعضا", icon: "📈", features: ["weekly_report", "monthly_report"] },
  { href: "/reports/weekly", label: "گزارش‌های مدیریتی", icon: "🗂️", features: ["weekly_report", "monthly_report"] },
  { href: "/exports", label: "خروجی گزارش‌ها", icon: "⬇️" },
  { href: "/ai", label: "دستیار هوشمند", icon: "🤖", features: ["ai_assistant", "ai_performance_analysis"] },
  { href: "/notifications", label: "مرکز پیام‌ها", icon: "✉️" },
  { href: "/features", label: "مرکز مدیریت قابلیت‌ها", icon: "🧩" },
  { href: "/automations", label: "اتوماسیون‌ها", icon: "⏱️" },
  { href: "/job-titles", label: "عناوین شغلی", icon: "🏷️", features: ["team_management"] },
  { href: "/platforms", label: "پلتفرم‌ها", icon: "📱", features: ["team_management"] },
  { href: "/settings", label: "تنظیمات", icon: "⚙️" },
  { href: "/audit", label: "تاریخچه فعالیت‌ها", icon: "📜" },
];

export default async function PanelLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  const db = getDb();
  const [features, settings] = await Promise.all([listFeatures(db), getSettings(db)]);
  const on = new Set(features.filter((f) => f.effective).map((f) => f.key));
  const items = NAV.filter((i) => !i.features || i.features.some((f) => on.has(f) && isImplemented(f)));

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="bg-dark text-white md:fixed md:inset-y-0 md:start-0 md:w-64 md:overflow-y-auto">
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-4">
          {settings.logo_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={settings.logo_url} alt="" className="h-9 w-9 rounded-lg bg-white object-contain p-0.5" />
            : <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-sm font-bold">MC</div>}
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{settings.product_name}</div>
            <div className="truncate text-xs text-white/60">{settings.org_name}</div>
          </div>
        </div>
        <details className="md:hidden">
          <summary className="cursor-pointer px-4 py-2 text-sm text-white/80">منو</summary>
          <div className="px-2 pb-3"><Nav items={items} /></div>
        </details>
        <div className="hidden px-2 py-3 md:block"><Nav items={items} /></div>
        <div className="border-t border-white/10 px-4 py-3 text-xs text-white/70 md:absolute md:inset-x-0 md:bottom-0">
          <div className="truncate">{admin.fullName}</div>
          <div className="ltr truncate text-white/50">{admin.email}</div>
          <form action={logoutAction} className="mt-2">
            <button type="submit" className="text-white/80 underline-offset-2 hover:underline">خروج</button>
          </form>
        </div>
      </aside>
      <main className="flex-1 p-4 md:ms-64 md:p-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
