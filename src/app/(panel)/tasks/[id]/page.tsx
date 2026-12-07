import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { TASK_STATUSES } from "@/lib/calendar/validation";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { listAudit } from "@/lib/repo/audit";
import { getTask, listTasks } from "@/lib/repo/tasks";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { deleteTaskAction, quickStatusAction, updateTaskAction } from "../actions";
import { loadTaskOptions } from "../options";
import { TaskForm } from "../task-form";

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const task = await getTask(db, id);
  if (!task) notFound();
  const sp = await searchParams;
  const [options, history, all] = await Promise.all([loadTaskOptions(db), listAudit(db, { entityId: id, limit: 30 }), listTasks(db, { includeTemplates: true })]);
  const subtasks = all.filter((t) => t.parent_id === id);
  const occurrences = all.filter((t) => t.recurrence_parent_id === id).slice(0, 10);
  const st = TASK_STATUSES.find((s) => s.value === task.status)!;

  return (
    <>
      <PageHeader title={task.title} description={`${st.emoji} ${st.label} · ${toPersianDigits(task.progress)}٪${task.assignee ? ` · ${task.assignee}` : ""}`}
        actions={<>{task.overdue && <Badge tone="red">عقب‌افتاده</Badge>}<Link href="/tasks" className="text-sm text-slate-500 hover:underline">بازگشت</Link></>} />
      {sp.created && <div className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">وظیفه ذخیره شد و مسئول مطلع شد.</div>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="اطلاعات وظیفه" className="lg:col-span-2">
          <TaskForm action={updateTaskAction.bind(null, id)} task={task} options={options} submitLabel="ذخیره تغییرات" />
        </Card>
        <div className="space-y-6">
          <Card title="تغییر سریع وضعیت">
            <div className="flex flex-wrap gap-2">
              {TASK_STATUSES.filter((s) => s.value !== task.status).map((s) => (
                <ActionForm key={s.value} action={quickStatusAction.bind(null, id, s.value)}>
                  <button className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs hover:border-brand dark:border-slate-700">{s.emoji} {s.label}</button>
                </ActionForm>
              ))}
            </div>
            {task.delay_reason && <p className="mt-3 text-xs text-slate-500">علت تأخیر: {task.delay_reason}</p>}
          </Card>
          <Card title="زیرمجموعه‌ها" actions={<Link href={`/tasks/new?parent=${id}`} className="text-sm text-brand hover:underline">+ زیرمجموعه</Link>}>
            {subtasks.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
              <ul className="space-y-1 text-sm">{subtasks.map((s) => <li key={s.id}><Link href={`/tasks/${s.id}`} className="hover:text-brand">{s.title}</Link> <span className="text-xs text-slate-500">· {TASK_STATUSES.find((x) => x.value === s.status)?.label}</span></li>)}</ul>
            )}
          </Card>
          {task.recurrence && (
            <Card title="نسخه‌های ساخته‌شده">
              {occurrences.length === 0 ? <p className="text-sm text-slate-500">هنوز نسخه‌ای ساخته نشده است.</p> : (
                <ul className="space-y-1 text-sm">{occurrences.map((o) => <li key={o.id}><Link href={`/tasks/${o.id}`} className="hover:text-brand">{o.deadline ? formatJalali(o.deadline) : o.title}</Link> <span className="text-xs text-slate-500">· {TASK_STATUSES.find((x) => x.value === o.status)?.label}</span></li>)}</ul>
              )}
            </Card>
          )}
          <Card title="تاریخچه">
            <ul className="space-y-1.5 text-xs">
              {history.map((h) => (
                <li key={h.id} className="border-b border-slate-100 pb-1.5 dark:border-slate-800">
                  <div className="flex justify-between"><code className="ltr">{h.action}</code><span className="text-slate-500">{formatJalali(h.created_at, true)}</span></div>
                  {h.new_value != null && <div className="ltr truncate text-start text-slate-500">{JSON.stringify(h.new_value)}</div>}
                  {h.reason && <div className="text-slate-500">{h.reason}</div>}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="حذف">
            <ActionForm action={deleteTaskAction.bind(null, id)} className="space-y-2" confirm="این وظیفه حذف شود؟ سوابق حفظ می‌شود.">
              <TextField name="reason" label="دلیل حذف" required />
              <SubmitButton variant="danger">حذف وظیفه</SubmitButton>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
