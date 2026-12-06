import { ActionForm, MultiSelect, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import type { FormState } from "@/lib/actions";
import { toJalaliString } from "@/lib/jalali";
import { CAMPAIGN_STATUSES, kpiLines, type CampaignRow } from "@/lib/repo/campaigns";

export function CampaignForm({ action, campaign, people, platforms, submit }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  campaign?: CampaignRow;
  people: { id: string; full_name: string }[];
  platforms: { id: string; name: string }[];
  submit: string;
}) {
  const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));
  return (
    <ActionForm action={action} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="name" label="نام کمپین" defaultValue={campaign?.name} required />
        <SelectField name="status" label="وضعیت" defaultValue={campaign?.status ?? "planned"} options={CAMPAIGN_STATUSES} />
        <TextField name="start_date" label="تاریخ شروع" dir="ltr" placeholder="1405/09/15" defaultValue={toJalaliString(campaign?.start_date)} />
        <TextField name="end_date" label="تاریخ پایان" dir="ltr" placeholder="1405/09/30" defaultValue={toJalaliString(campaign?.end_date)} />
        <TextField name="budget" label="بودجه (تومان)" dir="ltr" defaultValue={campaign?.budget != null ? String(campaign.budget) : ""} />
        <SelectField name="manager_id" label="مدیر کمپین" defaultValue={campaign?.manager_id} emptyLabel="—" options={personOptions} />
      </div>
      <TextArea name="goal" label="هدف" defaultValue={campaign?.goal ?? ""} />
      <div className="grid gap-4 md:grid-cols-2">
        <MultiSelect name="member_ids" label="اعضای مرتبط" options={personOptions} defaultValues={campaign?.member_ids ?? []} hint="با Ctrl چند مورد انتخاب کنید." />
        <MultiSelect name="platform_ids" label="پلتفرم‌ها" options={platforms.map((p) => ({ value: p.id, label: p.name }))} defaultValues={campaign?.platform_ids ?? []} />
      </div>
      <TextArea name="kpi" label="KPI" rows={4} defaultValue={campaign ? kpiLines(campaign.kpi) : ""} hint="هر خط یک شاخص: «عنوان | هدف | مقدار واقعی». مقدار واقعی را بعداً وارد کنید؛ سیستم این اعداد را خودش اندازه نمی‌گیرد." />
      <TextArea name="notes" label="یادداشت" defaultValue={campaign?.notes ?? ""} />
      <SubmitButton>{submit}</SubmitButton>
    </ActionForm>
  );
}
