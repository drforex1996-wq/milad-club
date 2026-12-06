import { ActionForm, Checkbox, CheckboxGroup, MultiSelect, SelectField, SubmitButton, TextField } from "@/components/form";
import type { FormState } from "@/lib/actions";
import type { TemplateRow } from "@/lib/repo/reports";
import { WEEKDAYS } from "@/lib/time";

export function TemplateMetaForm({ action, template, titles, people, submitLabel }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  template?: TemplateRow;
  titles: { id: string; title: string }[];
  people: { id: string; full_name: string }[];
  submitLabel: string;
}) {
  const custom = !template || template.kind === "custom";
  return (
    <ActionForm action={action} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="title" label="عنوان فرم" defaultValue={template?.title} required />
        <TextField name="description" label="توضیحات" defaultValue={template?.description} />
        {custom && <TextField name="send_time" label="ساعت ارسال خودکار" dir="ltr" placeholder="خالی = فقط از منوی ربات" defaultValue={template?.send_time} />}
        <SelectField name="destination" label="مقصد گزارش" defaultValue={template?.destination ?? "admins"}
          options={[{ value: "admins", label: "ادمین‌ها" }, { value: "manager", label: "مدیر مستقیم" }, { value: "both", label: "هر دو" }]} />
        <TextField name="reminder_count" label="تعداد یادآوری" dir="ltr" defaultValue={String(template?.reminder_count ?? 1)} />
        <TextField name="reminder_interval_minutes" label="فاصله یادآوری (دقیقه)" dir="ltr" defaultValue={String(template?.reminder_interval_minutes ?? 60)} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <MultiSelect name="job_title_ids" label="عنوان‌های شغلی هدف" hint="خالی = همه" options={titles.map((t) => ({ value: t.id, label: t.title }))} defaultValues={template?.job_title_ids ?? []} />
        <MultiSelect name="user_ids" label="افراد منتخب" hint="خالی = همه" options={people.map((p) => ({ value: p.id, label: p.full_name }))} defaultValues={template?.user_ids ?? []} />
      </div>
      <CheckboxGroup name="days" label="روزهای ارسال (خالی = روزهای کاری هر عضو)" options={WEEKDAYS.map((d) => ({ value: String(d.value), label: d.label }))} defaultValues={(template?.days ?? []).map(String)} />
      <Checkbox name="is_active" label="فعال" defaultChecked={template?.is_active ?? true} />
      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
