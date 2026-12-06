import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, CheckboxGroup, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Badge, Card, PageHeader } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { listPlatforms } from "@/lib/repo/catalog";
import { campaignOptions, contentTypes } from "@/lib/repo/content";
import { getIdea, ideaStatusLabel } from "@/lib/repo/ideas";
import { memberOptions } from "@/lib/repo/members";
import { formatJalali } from "@/lib/time";
import { decideIdeaAction, ideaToContentAction, ideaToTaskAction, linkCampaignAction } from "../actions";

const MEDIA_LABEL: Record<string, string> = { photo: "تصویر", video: "ویدیو", document: "فایل", audio: "صوت", voice: "پیام صوتی", animation: "GIF" };

export default async function IdeaPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  if (!(await moduleOn("idea_bank"))) return <><PageHeader title="بانک ایده" /><ModuleOff name="بانک ایده" /></>;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const idea = await getIdea(db, id);
  if (!idea) notFound();
  const [people, platforms, types, campaigns, campaignsOn, tasksOn, calendarOn] = await Promise.all([
    memberOptions(db), listPlatforms(db, false), contentTypes(db), campaignOptions(db),
    moduleOn("campaign_management"), moduleOn("task_management"), moduleOn("content_calendar"),
  ]);
  const converted = idea.status === "converted";
  const description = [idea.description, idea.clarification && `توضیح تکمیلی ثبت‌کننده:\n${idea.clarification}`].filter(Boolean).join("\n\n");

  return (
    <>
      <PageHeader title={idea.title} description={`ثبت ${idea.submitter} · ${formatJalali(idea.created_at, true)}`} actions={<Link href="/ideas" className="text-sm text-brand">← بانک ایده</Link>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="جزئیات">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-slate-500">وضعیت</dt><dd><Badge tone={converted || idea.status === "approved" ? "green" : idea.status === "rejected" ? "red" : idea.status === "needs_info" ? "amber" : "blue"}>{ideaStatusLabel(idea.status)}</Badge></dd>
            <dt className="text-slate-500">پلتفرم پیشنهادی</dt><dd>{idea.platform ?? "—"}</dd>
            <dt className="text-slate-500">نوع محتوا</dt><dd>{idea.content_type ?? "—"}</dd>
            <dt className="text-slate-500">کمپین</dt><dd>{idea.campaign ?? "—"}</dd>
            <dt className="text-slate-500">لینک</dt><dd>{idea.link ? <a href={idea.link} target="_blank" rel="noopener noreferrer" className="text-brand underline" dir="ltr">{idea.link}</a> : "—"}</dd>
            <dt className="text-slate-500">فایل</dt><dd>{idea.media_type ? `${MEDIA_LABEL[idea.media_type] ?? idea.media_type} (در تلگرام؛ روی سرور ذخیره نشده)` : "—"}</dd>
            {idea.admin_note && <><dt className="text-slate-500">یادداشت مدیر</dt><dd>{idea.admin_note}</dd></>}
            {idea.decided_by_name && <><dt className="text-slate-500">آخرین تصمیم</dt><dd>{idea.decided_by_name} · {formatJalali(idea.decided_at, true)}</dd></>}
            {idea.task_id && <><dt className="text-slate-500">وظیفه</dt><dd><Link href={`/tasks/${idea.task_id}`} className="text-brand underline">مشاهده وظیفه</Link></dd></>}
            {idea.content_id && <><dt className="text-slate-500">محتوا</dt><dd><Link href={`/calendar/${idea.content_id}`} className="text-brand underline">مشاهده در تقویم</Link></dd></>}
          </dl>
          <p className="mt-4 whitespace-pre-line text-sm leading-7">{description || "بدون توضیح"}</p>
        </Card>

        {!converted && (
          <Card title="تصمیم">
            <ActionForm action={decideIdeaAction.bind(null, idea.id)} className="space-y-3">
              <SelectField name="decision" label="اقدام" options={[
                { value: "approve", label: "تأیید" }, { value: "needs_info", label: "درخواست توضیح" },
                { value: "reject", label: "رد" }, { value: "archive", label: "بایگانی" },
              ]} />
              <TextArea name="note" label="یادداشت برای ثبت‌کننده" hint="برای «درخواست توضیح» الزامی است. از طریق ربات ارسال می‌شود." />
              <SubmitButton>ثبت تصمیم</SubmitButton>
            </ActionForm>
            {campaignsOn && (
              <ActionForm action={linkCampaignAction.bind(null, idea.id)} className="mt-6 flex items-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex-1"><SelectField name="campaign_id" label="اتصال به کمپین" defaultValue={idea.campaign_id} emptyLabel="—" options={campaigns.map((c) => ({ value: c.id, label: c.name }))} /></div>
                <SubmitButton variant="secondary">ذخیره</SubmitButton>
              </ActionForm>
            )}
          </Card>
        )}

        {!converted && tasksOn && (
          <Card title="تبدیل به وظیفه">
            <ActionForm action={ideaToTaskAction.bind(null, idea.id)} className="space-y-3">
              <TextField name="title" label="عنوان وظیفه" defaultValue={idea.title} required />
              <input type="hidden" name="description" value={description} />
              <SelectField name="assignee_id" label="مسئول" defaultValue={idea.submitted_by} options={people.map((p) => ({ value: p.id, label: p.full_name }))} />
              <div className="grid grid-cols-2 gap-3">
                <TextField name="deadline_date" label="ددلاین" dir="ltr" placeholder="1405/09/20" />
                <TextField name="deadline_time" label="ساعت" dir="ltr" placeholder="17:00" />
              </div>
              <TextField name="estimated_hours" label="زمان تخمینی (ساعت)" dir="ltr" />
              <SubmitButton>ایجاد وظیفه</SubmitButton>
            </ActionForm>
          </Card>
        )}

        {!converted && calendarOn && (
          <Card title="ورود به تقویم محتوایی">
            <ActionForm action={ideaToContentAction.bind(null, idea.id)} className="space-y-3">
              <TextField name="title" label="عنوان محتوا" defaultValue={idea.title} required />
              <input type="hidden" name="scenario" value={description} />
              <TextField name="publish_date" label="تاریخ انتشار" dir="ltr" placeholder="1405/09/25" required />
              <SelectField name="content_type_id" label="نوع محتوا" defaultValue={idea.content_type_id} emptyLabel="—" options={types.map((t) => ({ value: t.id, label: t.name }))} />
              <CheckboxGroup name="platform_ids" label="پلتفرم‌ها" defaultValues={idea.platform_id ? [idea.platform_id] : []} options={platforms.map((p) => ({ value: p.id, label: p.name }))} />
              <SelectField name="producer_id" label="تولیدکننده" defaultValue={idea.submitted_by} emptyLabel="—" options={people.map((p) => ({ value: p.id, label: p.full_name }))} />
              <SubmitButton>افزودن به تقویم</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
