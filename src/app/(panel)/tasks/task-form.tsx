import { ActionForm, CheckboxGroup, Checkbox, MultiSelect, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import type { FormState } from "@/lib/actions";
import { PRIORITIES, TASK_STATUSES } from "@/lib/calendar/validation";
import { tehranNow } from "@/lib/dates";
import { toJalaliString } from "@/lib/jalali";
import type { TaskRow } from "@/lib/repo/tasks";
import { WEEKDAYS } from "@/lib/time";

export interface TaskFormOptions {
  people: { id: string; full_name: string }[];
  tasks: { id: string; title: string }[];
  content: { id: string; title: string }[];
}

export function TaskForm({ action, task, options, defaults, submitLabel }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  task?: TaskRow;
  options: TaskFormOptions;
  defaults?: { contentId?: string; parentId?: string };
  submitLabel: string;
}) {
  const people = options.people.map((p) => ({ value: p.id, label: p.full_name }));
  const otherTasks = options.tasks.filter((t) => t.id !== task?.id).map((t) => ({ value: t.id, label: t.title }));
  const dl = task?.deadline ? tehranNow(new Date(task.deadline)) : null;
  const rec = (task?.recurrence ?? null) as { freq?: string; days?: number[]; day?: number; until?: string; deadline_time?: string; working_days_only?: boolean } | null;
  return (
    <ActionForm action={action} className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="title" label="عنوان" defaultValue={task?.title} required />
        <SelectField name="assignee_id" label="مسئول" defaultValue={task?.assignee_id} emptyLabel="—" options={people} />
        <SelectField name="priority" label="اولویت" defaultValue={task?.priority ?? "normal"} options={PRIORITIES} />
        <SelectField name="status" label="وضعیت" defaultValue={task?.status ?? "todo"} options={TASK_STATUSES.map((s) => ({ value: s.value, label: `${s.emoji} ${s.label}` }))} />
        <TextField name="start_date" label="تاریخ شروع" dir="ltr" placeholder="1405/09/15" defaultValue={toJalaliString(task?.start_date)} />
        <div className="grid grid-cols-2 gap-2">
          <TextField name="deadline_date" label="ددلاین" dir="ltr" placeholder="1405/09/20" defaultValue={dl ? toJalaliString(dl.date) : ""} />
          <TextField name="deadline_time" label="ساعت" dir="ltr" placeholder="18:00" defaultValue={dl?.time ?? rec?.deadline_time} />
        </div>
        <TextField name="progress" label="درصد پیشرفت" dir="ltr" defaultValue={String(task?.progress ?? 0)} />
        <TextField name="estimated_hours" label="زمان تخمینی (ساعت)" dir="ltr" defaultValue={task?.estimated_hours != null ? String(task.estimated_hours) : ""} />
        <SelectField name="content_id" label="محتوای مرتبط" defaultValue={task?.content_id ?? defaults?.contentId} emptyLabel="—" options={options.content.map((c) => ({ value: c.id, label: c.title }))} />
        <SelectField name="parent_id" label="زیرمجموعه وظیفه" defaultValue={task?.parent_id ?? defaults?.parentId} emptyLabel="—" options={otherTasks} />
        <SelectField name="approver_id" label="تأییدکننده" defaultValue={task?.approver_id} emptyLabel="—" options={people} />
        <TextField name="file_ref" label="فایل یا لینک مرتبط" dir="ltr" defaultValue={task?.file_ref} />
      </div>
      <TextArea name="description" label="شرح" defaultValue={task?.description} rows={4} />
      <div className="grid gap-4 md:grid-cols-2">
        <MultiSelect name="collaborator_ids" label="همکاران" options={people} defaultValues={task?.collaborator_ids ?? []} hint="Ctrl برای چند انتخاب" />
        <MultiSelect name="depends_on" label="وابسته به" options={otherTasks} defaultValues={task?.depends_on.map((d) => d.id) ?? []} />
      </div>
      <TextArea name="notes" label="توضیحات" defaultValue={task?.notes} rows={2} />

      <fieldset className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <legend className="px-1 text-sm font-semibold">تکرار (اختیاری)</legend>
        <p className="text-xs text-slate-500">وظیفه تکرارشونده یک الگو است و هر روزِ مطابق، یک نسخه با ددلاین همان روز برای مسئول ساخته می‌شود.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <SelectField name="recurrence_freq" label="تکرار" defaultValue={rec?.freq ?? ""} emptyLabel="بدون تکرار"
            options={[{ value: "daily", label: "روزانه" }, { value: "weekly", label: "هفتگی" }, { value: "monthly", label: "ماهانه" }]} />
          <TextField name="recurrence_day" label="روز ماه (ماهانه، ۱ تا ۲۸)" dir="ltr" defaultValue={rec?.day ? String(rec.day) : ""} />
          <TextField name="recurrence_until" label="تا تاریخ" dir="ltr" placeholder="1405/12/29" defaultValue={toJalaliString(rec?.until)} />
        </div>
        <CheckboxGroup name="recurrence_days" label="روزهای هفته (هفتگی)" options={WEEKDAYS.map((d) => ({ value: String(d.value), label: d.label }))} defaultValues={(rec?.days ?? []).map(String)} />
        <Checkbox name="recurrence_working_days" label="فقط روزهای کاری مسئول (روزانه)" defaultChecked={rec?.working_days_only} />
      </fieldset>
      {task && <TextField name="reason" label="دلیل تغییر" hint="تغییر ددلاین، مسئول یا اولویت در تاریخچه ثبت می‌شود" />}
      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
