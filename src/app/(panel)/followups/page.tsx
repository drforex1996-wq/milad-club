import Link from "next/link";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { addDays, tehranNow } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { publicationSlots } from "@/lib/repo/publication";
import { blockerLabel, listBlockers, listTasks, listTimeRequests } from "@/lib/repo/tasks";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { decideTimeRequestAction, resolveBlockerAction } from "../tasks/actions";

export default async function FollowupsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const { tab } = await searchParams;
  const db = getDb();
  const today = tehranNow().date;
  const [blockers, resolved, requests, overdue, slots] = await Promise.all([
    listBlockers(db, { status: "open" }), tab === "history" ? listBlockers(db, { status: "resolved" }) : Promise.resolve([]),
    listTimeRequests(db, "pending"), listTasks(db, { status: "overdue", includeTemplates: false }), publicationSlots(db, addDays(today, -3), today),
  ]);
  const unreported = slots.filter((s) => !s.status);

  return (
    <>
      <PageHeader title="موانع و پیگیری‌ها" description="موارد نیازمند تصمیم یا اقدام مدیر"
        actions={<Link href={tab === "history" ? "/followups" : "/followups?tab=history"} className="text-sm text-brand hover:underline">{tab === "history" ? "موارد باز" : "موانع رفع‌شده"}</Link>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`موانع اجرایی باز (${toPersianDigits(blockers.length)})`}>
          {blockers.length === 0 ? <EmptyState title="مانع بازی وجود ندارد." /> : (
            <ul className="space-y-4">
              {blockers.map((b) => (
                <li key={b.id} className="rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                  <div className="flex justify-between gap-2 text-sm"><span className="font-medium">{b.user_name}</span><Badge tone="red">{blockerLabel(b.category)}</Badge></div>
                  {b.task && <div className="text-xs text-slate-500">وظیفه: <Link href={`/tasks/${b.task_id}`} className="text-brand">{b.task}</Link></div>}
                  {b.description && <p className="mt-1 text-sm">{b.description}</p>}
                  <div className="text-xs text-slate-500">{formatJalali(b.created_at, true)} · منبع: {b.source}</div>
                  <ActionForm action={resolveBlockerAction.bind(null, b.id)} className="mt-2 flex items-end gap-2">
                    <div className="flex-1"><TextField name="resolution" label="اقدام انجام‌شده" /></div>
                    <SubmitButton variant="secondary">رفع شد</SubmitButton>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`درخواست‌های تغییر زمان (${toPersianDigits(requests.length)})`}>
          {requests.length === 0 ? <EmptyState title="درخواستی در انتظار نیست." /> : (
            <ul className="space-y-4">
              {requests.map((r) => (
                <li key={r.id} className="rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                  <div className="text-sm font-medium">{r.user_name}{r.task && <> — <Link href={`/tasks/${r.task_id}`} className="text-brand">{r.task}</Link></>}</div>
                  {r.reason && <p className="mt-1 text-sm">{r.reason}</p>}
                  <div className="text-xs text-slate-500">ددلاین فعلی: {r.current_deadline ? formatJalali(r.current_deadline, true) : "—"}</div>
                  <ActionForm action={decideTimeRequestAction.bind(null, r.id, true)} className="mt-2 grid grid-cols-3 items-end gap-2">
                    <TextField name="deadline_date" label="ددلاین جدید" dir="ltr" placeholder="1405/09/20" />
                    <TextField name="deadline_time" label="ساعت" dir="ltr" placeholder="18:00" />
                    <SubmitButton>تأیید</SubmitButton>
                    <input type="hidden" name="note" value="" />
                  </ActionForm>
                  <ActionForm action={decideTimeRequestAction.bind(null, r.id, false)} className="mt-2 flex items-end gap-2">
                    <div className="flex-1"><TextField name="note" label="دلیل رد" /></div>
                    <SubmitButton variant="secondary">رد</SubmitButton>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`وظایف عقب‌افتاده (${toPersianDigits(overdue.length)})`}>
          {overdue.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
            <ul className="space-y-1.5 text-sm">{overdue.map((t) => (
              <li key={t.id} className="flex justify-between gap-2"><Link href={`/tasks/${t.id}`} className="hover:text-brand">{t.title}</Link>
                <span className="text-xs text-slate-500">{t.assignee ?? "—"} · {t.deadline && formatJalali(t.deadline, true)}</span></li>
            ))}</ul>
          )}
        </Card>

        <Card title={`انتشارهای گزارش‌نشده — ۳ روز اخیر (${toPersianDigits(unreported.length)})`}>
          {unreported.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
            <ul className="space-y-1.5 text-sm">{unreported.map((s) => (
              <li key={`${s.content_id}-${s.platform_id}`} className="flex justify-between gap-2"><Link href={`/calendar/${s.content_id}`} className="hover:text-brand">{s.title}</Link>
                <span className="text-xs text-slate-500">{s.platform} · {s.publisher ?? "—"}</span></li>
            ))}</ul>
          )}
        </Card>

        {tab === "history" && (
          <Card title="موانع رفع‌شده" className="lg:col-span-2">
            <ul className="space-y-1.5 text-sm">{resolved.map((b) => (
              <li key={b.id}>{b.user_name} · {blockerLabel(b.category)} · {b.description ?? "—"} <span className="text-xs text-slate-500">— رفع توسط {b.resolved_by_name} {b.resolved_at && formatJalali(b.resolved_at, true)}{b.resolution && `: ${b.resolution}`}</span></li>
            ))}</ul>
          </Card>
        )}
      </div>
    </>
  );
}
