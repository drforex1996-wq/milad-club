import { ActionForm, CheckboxGroup, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import type { FormState } from "@/lib/actions";
import { PRIORITIES } from "@/lib/calendar/validation";
import { tehranNow } from "@/lib/dates";
import { toJalaliString } from "@/lib/jalali";
import type { ContentRow } from "@/lib/repo/content";

export interface ContentFormOptions {
  types: { id: string; name: string }[];
  campaigns: { id: string; name: string }[];
  people: { id: string; full_name: string }[];
  platforms: { id: string; name: string }[];
}

export function ContentForm({ action, content, options, defaultDate, submitLabel }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  content?: ContentRow;
  options: ContentFormOptions;
  defaultDate?: string;
  submitLabel: string;
}) {
  const people = options.people.map((p) => ({ value: p.id, label: p.full_name }));
  const deadline = content?.deadline ? tehranNow(new Date(content.deadline)) : null;
  return (
    <ActionForm action={action} className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="title" label="عنوان" defaultValue={content?.title} required />
        <TextField name="topic" label="موضوع" defaultValue={content?.topic} />
        <SelectField name="content_type_id" label="نوع محتوا" defaultValue={content?.content_type_id} emptyLabel="—" options={options.types.map((t) => ({ value: t.id, label: t.name }))} />
        <SelectField name="campaign_id" label="کمپین" defaultValue={content?.campaign_id} emptyLabel="—" options={options.campaigns.map((c) => ({ value: c.id, label: c.name }))} />
        <TextField name="publish_date" label="تاریخ انتشار" dir="ltr" placeholder="1405/09/15" defaultValue={toJalaliString(content?.publish_date ?? defaultDate)} required />
        <TextField name="publish_time" label="ساعت انتشار" dir="ltr" placeholder="18:00" defaultValue={content?.publish_time} />
        <TextField name="audience" label="مخاطب هدف" defaultValue={content?.audience} />
        <SelectField name="priority" label="اولویت" defaultValue={content?.priority ?? "normal"} options={PRIORITIES} />
      </div>
      <CheckboxGroup name="platform_ids" label="پلتفرم‌ها" options={options.platforms.map((p) => ({ value: p.id, label: p.name }))} defaultValues={content?.platforms.map((p) => p.id) ?? []} />
      <div className="grid gap-4 md:grid-cols-3">
        <SelectField name="producer_id" label="مسئول تولید" defaultValue={content?.producer_id} emptyLabel="—" options={people} />
        <SelectField name="designer_id" label="مسئول طراحی" defaultValue={content?.designer_id} emptyLabel="—" options={people} />
        <SelectField name="editor_id" label="مسئول تدوین" defaultValue={content?.editor_id} emptyLabel="—" options={people} />
        <SelectField name="publisher_id" label="مسئول انتشار" defaultValue={content?.publisher_id} emptyLabel="—" options={people} />
        <SelectField name="approver_id" label="تأییدکننده" defaultValue={content?.approver_id} emptyLabel="—" options={people} />
        <div className="grid grid-cols-2 gap-2">
          <TextField name="deadline_date" label="ددلاین تولید" dir="ltr" placeholder="1405/09/14" defaultValue={deadline ? toJalaliString(deadline.date) : ""} />
          <TextField name="deadline_time" label="ساعت" dir="ltr" placeholder="18:00" defaultValue={deadline?.time} />
        </div>
      </div>
      <TextArea name="scenario" label="سناریو" rows={5} defaultValue={content?.scenario} />
      <TextArea name="caption" label="کپشن" rows={4} defaultValue={content?.caption} />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="cta" label="CTA" defaultValue={content?.cta} />
        <TextField name="notes" label="توضیحات" defaultValue={content?.notes} />
      </div>
      {content && <TextField name="reason" label="دلیل تغییر" hint="اختیاری؛ در تاریخچه ثبت می‌شود" />}
      <p className="text-xs text-slate-500">تاریخ‌ها را شمسی (۱۴۰۵/۰۹/۱۵) یا میلادی (2026-12-06) وارد کنید.</p>
      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
