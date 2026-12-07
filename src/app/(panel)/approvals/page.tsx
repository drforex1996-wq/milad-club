import Link from "next/link";
import { ActionForm, MultiSelect, SubmitButton, TextField } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { addDays, tehranNow } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { approvalStats, getVersion, pendingApprovals, reminderSettings } from "@/lib/repo/approval";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { decideAction, saveApprovalSettingsAction } from "./actions";

export default async function ApprovalsPage() {
  const admin = await requireAdmin();
  if (!(await moduleOn("content_approval"))) return <><PageHeader title="تأیید محتوا" /><ModuleOff name="تأیید محتوا" /></>;
  const db = getDb();
  const today = tehranNow().date;
  const [pending, settings, stats, admins, cfg] = await Promise.all([
    pendingApprovals(db, admin.userId, today), reminderSettings(db), approvalStats(db, addDays(today, -30), today),
    db.query<{ id: string; full_name: string }>(`select id, full_name from users where role = 'ADMIN' and status = 'active' and deleted_at is null order by full_name`),
    db.query<{ value: string[] }>(`select value from system_settings where key = 'approval_admin_ids'`),
  ]);
  const versions = await Promise.all(pending.map((p) => getVersion(db, p.version_id)));
  return (
    <>
      <PageHeader title="تأیید محتوا" description="تأیید به معنی مجوز انتشار است، نه ثبت انتشار. تأیید یک نسخه، نسخه‌های بعدی را تأیید نمی‌کند." />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="منتظر تصمیم" value={pending.length} tone={pending.length ? "warn" : undefined} />
        <StatCard label="تأییدشده (۳۰ روز)" value={stats.approved} />
        <StatCard label="درخواست اصلاح (۳۰ روز)" value={stats.changes} />
        <StatCard label="میانگین زمان تصمیم" value={stats.avg_minutes != null ? `${toPersianDigits(Math.round(stats.avg_minutes / 60 * 10) / 10)} ساعت` : "—"} />
        <StatCard label="انتشار معوق به‌خاطر تأیید" value={stats.delayed_publications} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {pending.length === 0 ? <EmptyState title="محتوایی منتظر تأیید نیست." /> : versions.map((v, i) => v && (
            <Card key={v.id} title={`${v.title} — نسخه ${toPersianDigits(v.version_no)}`} actions={pending[i].urgent ? <Badge tone="red">فوری</Badge> : undefined}>
              <div className="mb-3 text-sm text-slate-600 dark:text-slate-400">
                تولیدکننده: {v.submitter} · ارسال: {v.requested_at ? formatJalali(v.requested_at, true) : "—"} · انتشار: {formatJalali(`${v.publish_date}T12:00:00Z`)}{v.publish_time && ` ${v.publish_time}`}
                <div>پلتفرم: {v.platforms.join("، ") || "—"} · فایل‌ها: {toPersianDigits(v.media.length)} (در تلگرام قابل مشاهده است)</div>
                {v.note && <p className="mt-1">📝 {v.note}</p>}
                <Link href={`/calendar/${v.content_id}`} className="text-brand">جزئیات و نسخه‌های قبلی</Link>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <ActionForm action={decideAction.bind(null, v.id, "approved")}><SubmitButton>✅ تأیید نهایی</SubmitButton></ActionForm>
                <ActionForm action={decideAction.bind(null, v.id, "changes_requested")} className="space-y-2"><TextField name="comment" label="اصلاحات لازم" required /><SubmitButton variant="secondary">✏️ درخواست اصلاح</SubmitButton></ActionForm>
                <ActionForm action={decideAction.bind(null, v.id, "rejected")} className="space-y-2" confirm="این نسخه رد شود؟"><TextField name="comment" label="دلیل رد" /><SubmitButton variant="danger">❌ رد</SubmitButton></ActionForm>
              </div>
            </Card>
          ))}
        </div>
        <Card title="تأییدکنندگان و یادآوری مدیران">
          <ActionForm action={saveApprovalSettingsAction} className="space-y-3">
            <MultiSelect name="approval_admin_ids" label="ادمین‌های تأییدکننده" hint="خالی = تأییدکننده محتوا یا همه ادمین‌ها" options={admins.map((a) => ({ value: a.id, label: a.full_name }))} defaultValues={cfg[0]?.value ?? []} />
            <div className="grid grid-cols-2 gap-3">
              <TextField name="first_after_minutes" label="اولین یادآوری (دقیقه)" dir="ltr" defaultValue={String(settings.first_after_minutes)} />
              <TextField name="interval_minutes" label="فاصله (دقیقه)" dir="ltr" defaultValue={String(settings.interval_minutes)} />
              <TextField name="max_count" label="حداکثر تعداد" dir="ltr" defaultValue={String(settings.max_count)} />
              <TextField name="stop_after_hours" label="توقف پس از (ساعت)" dir="ltr" defaultValue={String(settings.stop_after_hours)} />
              <TextField name="window_start" label="ساعت مجاز از" dir="ltr" defaultValue={settings.window_start} />
              <TextField name="window_end" label="تا" dir="ltr" defaultValue={settings.window_end} />
              <TextField name="escalate_after_minutes" label="ارجاع به ادمین دیگر پس از (دقیقه)" dir="ltr" defaultValue={String(settings.escalate_after_minutes)} />
            </div>
            <SubmitButton variant="secondary">ذخیره</SubmitButton>
          </ActionForm>
          <p className="mt-3 text-xs text-slate-500">یادآوری‌ها فقط وقتی ماژول «یادآوری تأیید مدیر» روشن باشد ارسال می‌شوند و با ثبت تصمیم متوقف می‌شوند. تأخیر ناشی از تأیید نشدن جداگانه ثبت می‌شود و به حساب تولیدکننده نوشته نمی‌شود.</p>
        </Card>
      </div>
    </>
  );
}
