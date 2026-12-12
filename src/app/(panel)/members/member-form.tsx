import { ActionForm, CheckboxGroup, Checkbox, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import type { FormState } from "@/lib/actions";
import type { MemberDetail } from "@/lib/repo/members";
import { WEEKDAYS } from "@/lib/time";

export interface MemberFormOptions {
  jobTitles: { id: string; title: string }[];
  managers: { id: string; full_name: string }[];
  platforms: { id: string; name: string }[];
}

export function MemberForm({ action, member, options, submitLabel }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  member?: MemberDetail;
  options: MemberFormOptions;
  submitLabel: string;
}) {
  const managers = options.managers.filter((m) => m.id !== member?.id);
  return (
    <ActionForm action={action} className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="full_name" label="نام و نام خانوادگی" defaultValue={member?.full_name} required />
        <SelectField name="role" label="نقش دسترسی" defaultValue={member?.role ?? "TEAM_MEMBER"}
          options={[{ value: "TEAM_MEMBER", label: "عضو تیم" }, { value: "ADMIN", label: "ادمین" }]} />
        <SelectField name="job_title_id" label="عنوان شغلی" defaultValue={member?.job_title_id} emptyLabel="— بدون عنوان —"
          options={options.jobTitles.map((j) => ({ value: j.id, label: j.title }))} />
        <SelectField name="manager_id" label="مدیر مستقیم" defaultValue={member?.manager_id} emptyLabel="— ندارد —"
          options={managers.map((m) => ({ value: m.id, label: m.full_name }))} />
        <TextField name="email" label="ایمیل" type="email" dir="ltr" defaultValue={member?.email} hint="برای ورود ادمین به پنل لازم است" />
        <TextField name="avatar_url" label="تصویر پروفایل" dir="ltr" defaultValue={member?.avatar_url} hint="اختیاری، آدرس https" />
        {!member && (
          <TextField name="password" label="رمز عبور پنل" type="password" dir="ltr" autoComplete="new-password"
            hint="فقط برای ادمین؛ دست‌کم ۱۰ کاراکتر، حرف و عدد" />
        )}
      </div>

      <TextArea name="responsibilities" label="شرح مسئولیت‌ها" defaultValue={member?.responsibilities} />

      <CheckboxGroup name="work_days" label="روزهای کاری"
        options={WEEKDAYS.map((d) => ({ value: String(d.value), label: d.label }))}
        defaultValues={(member?.work_days ?? [6, 0, 1, 2, 3, 4]).map(String)} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <TextField name="work_start" label="شروع فعالیت" dir="ltr" defaultValue={member?.work_start.slice(0, 5) ?? "08:00"} />
        <TextField name="work_end" label="پایان فعالیت" dir="ltr" defaultValue={member?.work_end.slice(0, 5) ?? "16:00"} />
        <TextField name="warmup_time" label="پیام صبحگاهی" dir="ltr" defaultValue={member?.warmup_time} placeholder="پیش‌فرض" />
        <TextField name="midday_time" label="بررسی میان‌روز" dir="ltr" defaultValue={member?.midday_time} placeholder="پیش‌فرض" />
        <TextField name="checkout_time" label="گزارش پایان روز" dir="ltr" defaultValue={member?.checkout_time} placeholder="پیش‌فرض" />
      </div>
      <p className="-mt-3 text-xs text-slate-500">ساعت‌های پیام را خالی بگذارید تا زمان عنوان شغلی یا زمان پیش‌فرض سازمان (صفحه اتوماسیون‌ها) اعمال شود.</p>

      {options.platforms.length > 0 && (
        <CheckboxGroup name="platform_ids" label="پلتفرم‌های تحت مسئولیت"
          options={options.platforms.map((p) => ({ value: p.id, label: p.name }))}
          defaultValues={member?.platform_ids ?? []} />
      )}

      <div className="space-y-2">
        <Checkbox name="can_send_media" label="مجوز ارسال رسانه در ربات" defaultChecked={member?.can_send_media}
          hint="با فعال شدن ماژول توزیع رسانه (فاز ۳) استفاده می‌شود." />
        <Checkbox name="can_broadcast" label="مجوز ارسال گروهی" defaultChecked={member?.can_broadcast} />
        <Checkbox name="can_edit_calendar" label="مجوز ویرایش تقویم سوشال مدیا (مینی‌اپ تلگرام)" defaultChecked={member?.can_edit_calendar}
          hint="دکمه «🗓 تقویم سوشال مدیا» در ربات برای این عضو نمایش داده می‌شود. ادمین‌ها همیشه دسترسی دارند." />
      </div>

      {member && <TextField name="reason" label="دلیل تغییر" hint="اختیاری؛ در تاریخچه ثبت می‌شود" />}

      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
