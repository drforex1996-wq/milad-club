import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton, TextArea } from "@/components/form";
import { BarChart } from "@/components/report-view";
import { Badge, Card, PageHeader, StatCard } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { TASK_STATUSES } from "@/lib/calendar/validation";
import { addDays, weekStart } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { memberKpis } from "@/lib/kpi/period";
import { isUuid } from "@/lib/members/validation";
import { PRESETS, resolvePeriod } from "@/lib/periods";
import { getMember } from "@/lib/repo/members";
import { blockerLabel, listBlockers } from "@/lib/repo/tasks";
import { formatJalali } from "@/lib/time";
import { addNoteAction } from "../actions";

const pc = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("fa-IR")}٪`);

export default async function ProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const member = await getMember(db, id);
  if (!member) notFound();
  const sp = await searchParams;
  const { from, to, range } = resolvePeriod(sp);
  const [[k], tasks, blockers, feedback, notes] = await Promise.all([
    memberKpis(db, from, to, new Date(), id),
    db.query<{ id: string; title: string; status: string; deadline: string | null; completed_at: string | null; overdue: boolean }>(
      `select id, title, status, deadline, completed_at, (deadline < now() and status not in ('completed', 'cancelled')) as overdue from tasks
        where deleted_at is null and recurrence is null and assignee_id = $1
          and ((deadline at time zone 'Asia/Tehran')::date between $2::date and $3::date or (deadline is null and (created_at at time zone 'Asia/Tehran')::date between $2::date and $3::date))
        order by deadline nulls last limit 100`, [id, from, to]),
    listBlockers(db, { userId: id, from, to }),
    db.query<{ title: string; decision: string; comment: string | null; by: string; created_at: string }>(
      `select c.title, a.decision, a.comment, u.full_name as by, a.created_at from approvals a join content_versions v on v.id = a.version_id
         join content_items c on c.id = v.content_id join users u on u.id = a.decided_by
        where v.submitted_by = $1 and (a.created_at at time zone 'Asia/Tehran')::date between $2::date and $3::date order by a.created_at desc limit 30`, [id, from, to]),
    db.query<{ id: string; note: string; author: string; created_at: string; period_from: string | null; period_to: string | null }>(
      `select n.id, n.note, u.full_name as author, n.created_at, n.period_from::text, n.period_to::text from performance_notes n join users u on u.id = n.author_id where n.user_id = $1 order by n.created_at desc limit 20`, [id]),
  ]);
  // Trend: last 8 weeks.
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(weekStart(to), -7 * (7 - i)));
  const trend = await Promise.all(weeks.map(async (w) => ({ w, k: (await memberKpis(db, w, addDays(w, 6), new Date(), id))[0] })));
  const label = (w: string) => formatJalali(`${w}T12:00:00Z`).split(" ").slice(0, 2).join(" ");
  const DEC: Record<string, string> = { approved: "✅ تأیید", changes_requested: "✏️ اصلاح", rejected: "❌ رد", comment: "💬 نظر" };

  return (
    <>
      <PageHeader title={`پروفایل عملکرد — ${member.full_name}`} description={`${member.job_title ?? ""} · ${formatJalali(`${from}T12:00:00Z`)} تا ${formatJalali(`${to}T12:00:00Z`)}`}
        actions={<Link href={`/api/export?type=individual&format=xlsx&from=${from}&to=${to}&user=${id}`} className="text-sm text-brand">خروجی Excel</Link>} />
      <div className="mb-4 flex flex-wrap gap-1 text-sm">
        {PRESETS.filter((p) => p.value !== "custom").map((p) => <Link key={p.value} href={`/performance/${id}?range=${p.value}`} className={`rounded-full px-3 py-1 ${range === p.value ? "bg-brand text-white" : "bg-white dark:bg-slate-900"}`}>{p.label}</Link>)}
      </div>
      {k && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
          <StatCard label="وظایف تکمیل‌شده" value={`${k.tasks_completed.toLocaleString("fa-IR")} از ${k.tasks_assigned.toLocaleString("fa-IR")}`} />
          <StatCard label="تحویل به‌موقع" value={pc(k.on_time_rate)} />
          <StatCard label="محتوای تولیدشده" value={k.content_produced} />
          <StatCard label="میانگین کیفیت" value={k.avg_quality ?? "—"} />
          <StatCard label="اصلاحات" value={k.corrections} />
          <StatCard label="ثبت گزارش روزانه" value={pc(k.reporting_rate)} />
          <StatCard label="مشارکت صبحگاهی" value={pc(k.participation_rate)} />
          <StatCard label="موانع اعلام‌شده" value={k.blockers} />
          <StatCard label="تأخیر قابل انتساب" value={k.attributable_delays} />
          <StatCard label="تأخیر خارج از اختیار" value={k.external_delays} />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="روند امتیاز کیفیت (۸ هفته)"><BarChart points={trend.map((t) => ({ label: label(t.w), value: t.k?.avg_quality ?? null }))} max={10} /></Card>
        <Card title="روند تحویل به‌موقع (۸ هفته)"><BarChart points={trend.map((t) => ({ label: label(t.w), value: t.k?.on_time_rate ?? null }))} max={100} unit="٪" /></Card>
        <Card title="تاریخچه وظایف">
          <ul className="space-y-1 text-sm">{tasks.map((t) => (
            <li key={t.id} className="flex justify-between gap-2"><Link href={`/tasks/${t.id}`} className="hover:text-brand">{TASK_STATUSES.find((s) => s.value === t.status)?.emoji} {t.title}</Link>
              <span className="text-xs text-slate-500">{t.deadline ? formatJalali(t.deadline, true) : "—"}{t.overdue && " ⚠️"}</span></li>
          ))}{tasks.length === 0 && <li className="text-slate-500">—</li>}</ul>
        </Card>
        <Card title="بازخورد مدیر روی محتوا">
          <ul className="space-y-1.5 text-sm">{feedback.map((f, i) => <li key={i}>{DEC[f.decision]} — {f.title}{f.comment && <span className="text-slate-500">: {f.comment}</span>} <span className="text-xs text-slate-500">({f.by})</span></li>)}
            {feedback.length === 0 && <li className="text-slate-500">—</li>}</ul>
        </Card>
        <Card title="موانع اجرایی">
          <ul className="space-y-1 text-sm">{blockers.map((b) => <li key={b.id}>{blockerLabel(b.category)} {b.task && `— ${b.task}`} <Badge tone={b.status === "open" ? "red" : "green"}>{b.status === "open" ? "باز" : "رفع‌شده"}</Badge></li>)}
            {blockers.length === 0 && <li className="text-slate-500">—</li>}</ul>
        </Card>
        <Card title="ارزیابی کیفی">
          <ActionForm action={addNoteAction.bind(null, id, from, to)} className="mb-4 space-y-2">
            <TextArea name="note" label="" rows={3} />
            <SubmitButton variant="secondary">ثبت ارزیابی</SubmitButton>
          </ActionForm>
          <ul className="space-y-2 text-sm">{notes.map((x) => <li key={x.id} className="border-b border-slate-100 pb-2 dark:border-slate-800"><p className="whitespace-pre-line">{x.note}</p><p className="text-xs text-slate-500">{x.author} · {formatJalali(x.created_at, true)}</p></li>)}</ul>
        </Card>
      </div>
    </>
  );
}
