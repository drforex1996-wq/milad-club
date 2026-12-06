import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Badge, Card, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { memberOptions } from "@/lib/repo/members";
import { workload, type LoadState } from "@/lib/repo/workload";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { capacityAction, reassignAction } from "./actions";

const STATE: Record<LoadState, { label: string; tone: "red" | "amber" | "green" | "gray" }> = {
  over: { label: "بیش از ظرفیت", tone: "red" }, high: { label: "نزدیک به ظرفیت", tone: "amber" }, ok: { label: "متعادل", tone: "green" }, unknown: { label: "نامشخص", tone: "gray" },
};

export default async function WorkloadPage() {
  await requireAdmin();
  if (!(await moduleOn("workload_management"))) return <><PageHeader title="ظرفیت کاری" /><ModuleOff name="مدیریت ظرفیت کاری" /></>;
  const db = getDb();
  const [rows, people, openTasks] = await Promise.all([
    workload(db), memberOptions(db),
    db.query<{ id: string; title: string; assignee: string; deadline: string | null; estimated_hours: number | null }>(
      `select t.id, t.title, u.full_name as assignee, t.deadline, t.estimated_hours::float8 as estimated_hours
         from tasks t join users u on u.id = t.assignee_id
        where t.deleted_at is null and t.status not in ('completed', 'cancelled') and t.recurrence is null
        order by u.full_name, t.deadline nulls last limit 300`),
  ]);
  const n = (v: number | null) => (v == null ? "—" : toPersianDigits(v));
  return (
    <>
      <PageHeader title="ظرفیت کاری" description="بار کاری ۷ روز آینده (به‌همراه وظایف معوق و بدون ددلاین) در برابر ظرفیت تخمینی هر عضو. ظرفیت تخمینی ابزار برنامه‌ریزی است و معیار عملکرد فرد نیست." />
      <Card className="mb-6">
        <table className={tableCls.table}>
          <thead><tr>{["عضو", "وضعیت", "بار / ظرفیت (ساعت)", "درصد", "وظایف باز", "بدون تخمین", "فوری / مهم", "معوق", "منتظر وابستگی", "مانع باز", "ظرفیت هفتگی"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.user_id}>
                <td className={tableCls.td}>{r.full_name}<div className="text-xs text-slate-500">{r.job_title ?? ""}</div></td>
                <td className={tableCls.td}><Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge></td>
                <td className={tableCls.td}>{n(r.estimated_hours)} / {n(r.horizon_capacity)}</td>
                <td className={tableCls.td}>{r.load_pct == null ? "—" : `${toPersianDigits(r.load_pct)}٪`}</td>
                <td className={tableCls.td}>{n(r.open_tasks)}</td>
                <td className={tableCls.td}>{n(r.unestimated)}</td>
                <td className={tableCls.td}>{n(r.urgent)} / {n(r.high)}</td>
                <td className={tableCls.td}>{n(r.overdue)}</td>
                <td className={tableCls.td}>{n(r.waiting_on_dependency)}</td>
                <td className={tableCls.td}>{n(r.open_blockers)}</td>
                <td className={tableCls.td}>
                  <ActionForm action={capacityAction.bind(null, r.user_id)} className="flex items-end gap-1">
                    <div className="w-20"><TextField name="hours" label="ساعت" dir="ltr" defaultValue={r.capacity_hours != null ? String(r.capacity_hours) : ""} /></div>
                    <SubmitButton variant="secondary">ذخیره</SubmitButton>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-slate-500">«نامشخص» یعنی ظرفیت یا زمان تخمینی وظایف ثبت نشده است؛ در این حالت عددی حدس زده نمی‌شود. زمان تخمینی را در فرم وظیفه وارد کنید.</p>
      </Card>
      <Card title="بازتوزیع وظیفه">
        <ActionForm action={reassignAction} className="grid items-end gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">
          <SelectField name="task_id" label="وظیفه" emptyLabel="انتخاب کنید" options={openTasks.map((t) => ({ value: t.id, label: `${t.assignee} — ${t.title}${t.deadline ? ` (${formatJalali(t.deadline)})` : ""}${t.estimated_hours != null ? ` · ${t.estimated_hours} ساعت` : ""}` }))} />
          <SelectField name="to_user_id" label="به عضو" emptyLabel="انتخاب کنید" options={people.map((p) => ({ value: p.id, label: p.full_name }))} />
          <TextField name="reason" label="توضیح (اختیاری)" />
          <SubmitButton>انتقال</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
