import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Badge, ButtonLink, Card, PageHeader, StatCard, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { taskStatusLabel } from "@/lib/calendar/validation";
import { getDb } from "@/lib/db";
import { toJalaliString } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { campaignPerformance, campaignStatusLabel, getCampaign } from "@/lib/repo/campaigns";
import { listPlatforms } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { deleteCampaignAction, updateCampaignAction } from "../actions";
import { CampaignForm } from "../campaign-form";

const rate = (v: number | null) => (v == null ? "—" : `${toPersianDigits(v)}٪`);

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  if (!(await moduleOn("campaign_management"))) return <><PageHeader title="کمپین" /><ModuleOff name="مدیریت کمپین" /></>;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const c = await getCampaign(db, id);
  if (!c) notFound();
  const [perf, people, platforms] = await Promise.all([campaignPerformance(db, id), memberOptions(db), listPlatforms(db, false)]);
  return (
    <>
      <PageHeader
        title={c.name}
        description={`${campaignStatusLabel(c.status)} · ${c.start_date ? toJalaliString(c.start_date) : "—"} تا ${c.end_date ? toJalaliString(c.end_date) : "—"}${c.budget != null ? ` · بودجه ${toPersianDigits(c.budget.toLocaleString("en-US"))} تومان` : ""}`}
        actions={<div className="flex gap-2"><ButtonLink href={`/exports?type=campaign&campaign=${c.id}`} variant="secondary">خروجی</ButtonLink><Link href="/campaigns" className="self-center text-sm text-brand">← کمپین‌ها</Link></div>}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="تحقق تقویم کمپین" value={rate(perf.content.calendar_achievement)} />
        <StatCard label="انتشار انجام‌شده / گزارش‌شده" value={`${toPersianDigits(perf.content.published)} / ${toPersianDigits(perf.content.eligible)}`} />
        <StatCard label="تحویل به‌موقع وظایف" value={rate(perf.tasks.on_time_rate)} />
        <StatCard label="میانگین کیفیت" value={perf.content.avg_quality == null ? "—" : toPersianDigits(perf.content.avg_quality)} />
        <StatCard label="محتواهای برنامه‌ریزی‌شده" value={toPersianDigits(perf.content.planned_unique)} />
        <StatCard label="انتشار بدون گزارش" value={toPersianDigits(perf.content.unreported)} tone={perf.content.unreported ? "warn" : undefined} />
        <StatCard label="وظایف" value={`${toPersianDigits(perf.tasks.completed)} از ${toPersianDigits(perf.tasks.total)}`} />
        <StatCard label="وظایف عقب‌افتاده" value={toPersianDigits(perf.tasks.overdue)} tone={perf.tasks.overdue ? "warn" : undefined} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="KPI">
          {c.kpi.length === 0 ? <p className="text-sm text-slate-500">شاخصی تعریف نشده است.</p> : (
            <table className={tableCls.table}>
              <thead><tr>{["شاخص", "هدف", "مقدار واقعی"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
              <tbody>{c.kpi.map((k, i) => <tr key={i}><td className={tableCls.td}>{k.label}</td><td className={tableCls.td}>{k.target || "—"}</td><td className={tableCls.td}>{k.actual ?? "ثبت نشده"}</td></tr>)}</tbody>
            </table>
          )}
          <p className="mt-3 text-xs text-slate-500">اعضا: {c.members.join("، ") || "—"} · پلتفرم‌ها: {c.platforms.join("، ") || "—"} · مدیر: {c.manager ?? "—"}</p>
        </Card>
        <Card title="عملکرد پلتفرم‌ها">
          {perf.platforms.length === 0 ? <p className="text-sm text-slate-500">محتوایی به این کمپین وصل نشده است.</p> : (
            <table className={tableCls.table}>
              <thead><tr>{["پلتفرم", "برنامه", "منتشرشده", "منتشرنشده", "بدون گزارش"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
              <tbody>{perf.platforms.map((p) => <tr key={p.platform}><td className={tableCls.td}>{p.platform}</td><td className={tableCls.td}>{toPersianDigits(p.planned)}</td><td className={tableCls.td}>{toPersianDigits(p.published)}</td><td className={tableCls.td}>{toPersianDigits(p.not_published)}</td><td className={tableCls.td}>{toPersianDigits(p.unreported)}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
        <Card title="تقویم محتوایی کمپین">
          {perf.items.length === 0 ? <p className="text-sm text-slate-500">در فرم محتوا، کمپین را انتخاب کنید.</p> : (
            <ul className="space-y-1 text-sm">{perf.items.map((i) => <li key={i.id}><Link href={`/calendar/${i.id}`} className="hover:text-brand">{toJalaliString(i.publish_date)} — {i.title}</Link> <span className="text-xs text-slate-500">({i.stage}{i.platforms ? ` · ${i.platforms}` : ""})</span></li>)}</ul>
          )}
        </Card>
        <Card title="وظایف کمپین">
          {perf.task_list.length === 0 ? <p className="text-sm text-slate-500">در فرم وظیفه، کمپین را انتخاب کنید.</p> : (
            <ul className="space-y-1 text-sm">{perf.task_list.map((t) => <li key={t.id}><Link href={`/tasks/${t.id}`} className="hover:text-brand">{t.title}</Link> <span className="text-xs text-slate-500">{t.assignee ?? "—"} · {formatJalali(t.deadline, true)} · {taskStatusLabel(t.status)}</span>{t.late && <> <Badge tone="red">تأخیر</Badge></>}</li>)}</ul>
          )}
        </Card>
        <Card title="ویرایش کمپین" className="lg:col-span-2">
          <CampaignForm action={updateCampaignAction.bind(null, c.id)} campaign={c} people={people} platforms={platforms} submit="ذخیره تغییرات" />
        </Card>
        <Card title="حذف کمپین">
          <ActionForm action={deleteCampaignAction.bind(null, c.id)} confirm="کمپین حذف شود؟ محتوا و وظایف آن باقی می‌مانند." className="flex items-end gap-2">
            <div className="flex-1"><TextField name="reason" label="دلیل حذف" required /></div>
            <SubmitButton variant="danger">حذف</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
