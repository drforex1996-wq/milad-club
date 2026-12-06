import Link from "next/link";
import { ModuleOff } from "@/components/module-off";
import { Badge, ButtonLink, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { toJalaliString } from "@/lib/jalali";
import { campaignStatusLabel, CAMPAIGN_STATUSES, listCampaigns } from "@/lib/repo/campaigns";
import { toPersianDigits } from "@/lib/time";

const tone = { planned: "blue", active: "green", paused: "amber", completed: "gray", cancelled: "red" } as const;

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdmin();
  if (!(await moduleOn("campaign_management"))) return <><PageHeader title="کمپین‌ها" /><ModuleOff name="مدیریت کمپین" /></>;
  const sp = await searchParams;
  const status = CAMPAIGN_STATUSES.some((s) => s.value === sp.status) ? sp.status : undefined;
  const rows = await listCampaigns(getDb(), { status });
  return (
    <>
      <PageHeader title="کمپین‌ها" description="محتوا و وظایف را در فرم تقویم و وظیفه به کمپین وصل کنید؛ عملکرد هر کمپین جداگانه محاسبه می‌شود." actions={<ButtonLink href="/campaigns/new">+ کمپین جدید</ButtonLink>} />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {[{ value: "", label: "همه" }, ...CAMPAIGN_STATUSES].map((s) => (
          <Link key={s.value} href={s.value ? `/campaigns?status=${s.value}` : "/campaigns"} className={`rounded-lg border px-3 py-1.5 ${(status ?? "") === s.value ? "border-brand bg-brand/10" : "border-slate-300 dark:border-slate-700"}`}>{s.label}</Link>
        ))}
      </div>
      {rows.length === 0 ? <EmptyState title="کمپینی ثبت نشده است." /> : (
        <table className={tableCls.table}>
          <thead><tr>{["نام", "وضعیت", "بازه", "مدیر", "پلتفرم‌ها", "محتوا", "وظایف"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className={tableCls.td}><Link href={`/campaigns/${c.id}`} className="font-medium hover:text-brand">{c.name}</Link></td>
                <td className={tableCls.td}><Badge tone={tone[c.status]}>{campaignStatusLabel(c.status)}</Badge></td>
                <td className={`${tableCls.td} text-xs`}>{c.start_date ? toJalaliString(c.start_date) : "—"} تا {c.end_date ? toJalaliString(c.end_date) : "—"}</td>
                <td className={tableCls.td}>{c.manager ?? "—"}</td>
                <td className={tableCls.td}>{c.platforms.join("، ") || "—"}</td>
                <td className={tableCls.td}>{toPersianDigits(c.content_count)}</td>
                <td className={tableCls.td}>{toPersianDigits(c.task_count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
