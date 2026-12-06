import { ActionForm, Checkbox, CheckboxGroup, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { tehranNow } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { toJalaliString } from "@/lib/jalali";
import { DEFAULT_TEMPLATES, TEMPLATE_LABELS, type TemplateKey } from "@/lib/messages/templates";
import { listJobTitles } from "@/lib/repo/catalog";
import { listStages } from "@/lib/repo/content";
import { getTemplates, isAutomationPaused } from "@/lib/repo/notifications";
import { linkRequired } from "@/lib/repo/publication";
import { listAlertRules, listHolidays, listSchedules, RECIPIENT_OPTIONS } from "@/lib/repo/schedules";
import { formatJalali, WEEKDAYS } from "@/lib/time";
import {
  addHolidayAction, deleteOverrideAction, pauseAction, removeHolidayAction, saveAlertRuleAction, saveLinkRequiredAction,
  saveMessageTemplateAction, saveOverrideAction, saveScheduleAction, saveStageAction,
} from "./actions";

const LEVEL = [{ value: "info", label: "اطلاع‌رسانی" }, { value: "warning", label: "هشدار" }, { value: "critical", label: "بحرانی" }];
const OWNER = [{ value: "producer", label: "مسئول تولید" }, { value: "designer", label: "مسئول طراحی" }, { value: "editor", label: "مسئول تدوین" }, { value: "approver", label: "تأییدکننده" }, { value: "publisher", label: "مسئول انتشار" }];

export default async function AutomationsPage() {
  await requireAdmin();
  const db = getDb();
  const [schedules, titles, holidays, rules, paused, templates, stages, linkReq] = await Promise.all([
    listSchedules(db), listJobTitles(db), listHolidays(db, tehranNow().date), listAlertRules(db), isAutomationPaused(db), getTemplates(db), listStages(db), linkRequired(db),
  ]);
  const days = WEEKDAYS.map((d) => ({ value: String(d.value), label: d.label }));
  return (
    <>
      <PageHeader title="اتوماسیون‌ها" description="زمان‌بندی پیام‌ها، یادآوری‌ها، هشدارها، تعطیلات و قالب پیام‌ها — بدون تغییر کد. همه زمان‌ها به وقت تهران است." />

      <Card className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>{paused ? <Badge tone="red">اتوماسیون متوقف است</Badge> : <Badge tone="green">اتوماسیون فعال است</Badge>}
            <p className="mt-1 text-sm text-slate-500">توقف موقت، پیام‌های زمان‌بندی‌شده، یادآوری‌ها و هشدارها را متوقف می‌کند؛ پیام‌های دستی ارسال می‌شوند.</p></div>
          <ActionForm action={pauseAction.bind(null, !paused)} confirm={paused ? undefined : "همه پیام‌های خودکار متوقف شوند؟"}>
            <SubmitButton variant={paused ? "primary" : "danger"}>{paused ? "ادامه اتوماسیون" : "توقف موقت"}</SubmitButton>
          </ActionForm>
        </div>
      </Card>

      <h2 className="mb-3 font-semibold">زمان‌بندی پیام‌ها</h2>
      <div className="mb-8 grid gap-4 lg:grid-cols-2">
        {schedules.map((s) => (
          <Card key={s.key} title={s.name_fa} actions={s.is_active ? <Badge tone="green">فعال</Badge> : <Badge>غیرفعال</Badge>}>
            <ActionForm action={saveScheduleAction.bind(null, s.key)} className="space-y-3">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <TextField name="default_time" label={s.audience === "members" ? "ساعت پیش‌فرض" : "ساعت"} dir="ltr" defaultValue={s.default_time} />
                <TextField name="reminder_count" label="تعداد یادآوری" dir="ltr" defaultValue={String(s.reminder_count)} />
                <TextField name="reminder_interval_minutes" label="فاصله (دقیقه)" dir="ltr" defaultValue={String(s.reminder_interval_minutes)} />
                <TextField name="catch_up_minutes" label="جبران تأخیر (دقیقه)" dir="ltr" defaultValue={String(s.catch_up_minutes)} />
                <TextField name="active_from" label="فعال از" dir="ltr" placeholder="اختیاری" defaultValue={toJalaliString(s.active_from)} />
                <TextField name="active_until" label="فعال تا" dir="ltr" placeholder="اختیاری" defaultValue={toJalaliString(s.active_until)} />
              </div>
              <CheckboxGroup name="days" label={s.audience === "members" ? "روزها (خالی = روزهای کاری هر عضو)" : "روزها"} options={days} defaultValues={(s.days ?? []).map(String)} />
              <Checkbox name="is_active" label="فعال" defaultChecked={s.is_active} />
              <SubmitButton variant="secondary">ذخیره</SubmitButton>
            </ActionForm>
            {s.audience === "members" && (
              <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                <p className="mb-2 text-xs font-semibold">ساعت متفاوت برای عنوان شغلی</p>
                {s.overrides.map((o) => (
                  <div key={o.id} className="mb-1 flex items-center justify-between text-sm">
                    <span>{o.job_title}: {o.is_active ? <span className="ltr">{o.send_time ?? s.default_time}</span> : "ارسال نشود"}</span>
                    <ActionForm action={deleteOverrideAction.bind(null, o.id)}><button className="text-xs text-accent">حذف</button></ActionForm>
                  </div>
                ))}
                <ActionForm action={saveOverrideAction.bind(null, s.key)} className="mt-2 grid grid-cols-[2fr_1fr_auto_auto] items-end gap-2">
                  <SelectField name="job_title_id" label="عنوان شغلی" emptyLabel="—" options={titles.map((t) => ({ value: t.id, label: t.title }))} />
                  <TextField name="send_time" label="ساعت" dir="ltr" />
                  <div className="pb-2"><Checkbox name="is_active" label="ارسال" defaultChecked /></div>
                  <SubmitButton variant="secondary">ثبت</SubmitButton>
                </ActionForm>
                <p className="mt-1 text-xs text-slate-500">اولویت: ساعت خود عضو (صفحه عضو) ← ساعت عنوان شغلی ← ساعت پیش‌فرض.</p>
              </div>
            )}
          </Card>
        ))}
      </div>

      <h2 className="mb-3 font-semibold">هشدارها</h2>
      <div className="mb-8 grid gap-4 lg:grid-cols-2">
        {rules.map((r) => (
          <Card key={r.key} title={r.name_fa} actions={r.is_active ? <Badge tone="green">فعال</Badge> : <Badge>غیرفعال</Badge>}>
            <ActionForm action={saveAlertRuleAction.bind(null, r.key)} className="space-y-3">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <SelectField name="level" label="سطح" defaultValue={r.level} options={LEVEL} />
                <TextField name="threshold_minutes" label="آستانه (دقیقه)" dir="ltr" defaultValue={String(r.threshold_minutes)} />
                <TextField name="repeat_count" label="تکرار" dir="ltr" defaultValue={String(r.repeat_count)} />
                <TextField name="repeat_interval_minutes" label="فاصله تکرار (دقیقه)" dir="ltr" defaultValue={String(r.repeat_interval_minutes)} />
                <TextField name="quiet_start" label="شروع سکوت" dir="ltr" defaultValue={r.quiet_start} />
                <TextField name="quiet_end" label="پایان سکوت" dir="ltr" defaultValue={r.quiet_end} />
              </div>
              <CheckboxGroup name="recipients" label="گیرندگان" options={RECIPIENT_OPTIONS} defaultValues={r.recipients} />
              <Checkbox name="is_active" label="فعال" defaultChecked={r.is_active} />
              <SubmitButton variant="secondary">ذخیره</SubmitButton>
            </ActionForm>
          </Card>
        ))}
      </div>
      <p className="-mt-6 mb-8 text-xs text-slate-500">
        آستانه: «نزدیک شدن به ددلاین» = چند دقیقه قبل؛ «محتوای فردا» = دقیقه از شروع روز (۹۰۰ = ساعت ۱۵)؛ «انتشار گزارش‌نشده» = چند دقیقه بعد از ساعت انتشار؛
        «گزارش ثبت‌نشده» = چند دقیقه بعد از ارسال فرم. هشدارهای بحرانی در ساعات سکوت هم ارسال می‌شوند. هر هشدار فقط یک بار (به‌علاوه تکرارهای تعیین‌شده) ارسال می‌شود.
      </p>

      <div className="mb-8 grid gap-6 lg:grid-cols-2">
        <Card title="روزهای تعطیل">
          <ActionForm action={addHolidayAction} className="mb-4 grid grid-cols-[1fr_2fr_auto] items-end gap-2">
            <TextField name="date" label="تاریخ" dir="ltr" placeholder="1405/12/29" />
            <TextField name="title" label="عنوان" />
            <SubmitButton variant="secondary">افزودن</SubmitButton>
          </ActionForm>
          <ul className="space-y-1 text-sm">
            {holidays.map((h) => (
              <li key={h.id} className="flex justify-between"><span>{formatJalali(`${h.holiday_date}T12:00:00Z`)} — {h.title}</span>
                <ActionForm action={removeHolidayAction.bind(null, h.id)}><button className="text-xs text-accent">حذف</button></ActionForm></li>
            ))}
            {holidays.length === 0 && <li className="text-slate-500">تعطیلی آینده‌ای ثبت نشده است.</li>}
          </ul>
        </Card>

        <Card title="گردش کار محتوا">
          <div className="space-y-2">
            {stages.map((s) => (
              <ActionForm key={s.key} action={saveStageAction.bind(null, s.key)} className="grid grid-cols-[2fr_1fr_2fr_auto_auto] items-end gap-2">
                <TextField name="name" label={s.key} defaultValue={s.name} />
                <TextField name="sort_order" label="ترتیب" dir="ltr" defaultValue={String(s.sort_order)} />
                <SelectField name="owner_role" label="مسئول" defaultValue={s.owner_role} options={OWNER} />
                <div className="pb-2"><Checkbox name="is_active" label="فعال" defaultChecked={s.is_active} /></div>
                <SubmitButton variant="secondary">ذخیره</SubmitButton>
              </ActionForm>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">مرحله «تأیید» فقط وقتی اجرا می‌شود که ماژول تأیید محتوا روشن باشد. با تکمیل هر مرحله، مسئول مرحله بعد مطلع می‌شود.</p>
          <ActionForm action={saveLinkRequiredAction} className="mt-4 flex items-center gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <Checkbox name="required" label="ثبت لینک پست هنگام اعلام انتشار اجباری باشد" defaultChecked={linkReq} />
            <SubmitButton variant="secondary">ذخیره</SubmitButton>
          </ActionForm>
        </Card>
      </div>

      <h2 className="mb-3 font-semibold">قالب پیام‌ها</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        {(Object.keys(DEFAULT_TEMPLATES) as TemplateKey[]).map((k) => (
          <Card key={k} title={TEMPLATE_LABELS[k]} actions={templates[k] !== DEFAULT_TEMPLATES[k] ? <Badge tone="blue">سفارشی</Badge> : undefined}>
            <ActionForm action={saveMessageTemplateAction.bind(null, k)} className="space-y-2">
              <TextArea name="body" label="" defaultValue={templates[k]} rows={3} />
              <p className="ltr text-start text-xs text-slate-500">{(DEFAULT_TEMPLATES[k].match(/\{[a-z_]+\}/g) ?? []).join(" ")}</p>
              <div className="flex gap-2"><SubmitButton variant="secondary">ذخیره</SubmitButton></div>
            </ActionForm>
            {templates[k] !== DEFAULT_TEMPLATES[k] && (
              <ActionForm action={saveMessageTemplateAction.bind(null, k)} className="mt-2"><input type="hidden" name="reset" value="1" /><button className="text-xs text-brand">بازگشت به متن پیش‌فرض</button></ActionForm>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
