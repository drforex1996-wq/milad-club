import { ActionForm, Checkbox, SubmitButton, TextField } from "@/components/form";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listJobTitles } from "@/lib/repo/catalog";
import { toPersianDigits } from "@/lib/time";
import { createJobTitleAction, deleteJobTitleAction, updateJobTitleAction } from "./actions";

export default async function JobTitlesPage() {
  await requireAdmin();
  const titles = await listJobTitles(getDb());
  return (
    <>
      <PageHeader title="عناوین شغلی" description="عنوان شغلی مستقل از نقش دسترسی است و نقش جدیدی ایجاد نمی‌کند. برای هر عنوان می‌توان قابلیت‌ها را جداگانه فعال کرد." />

      <Card title="عنوان جدید" className="mb-6">
        <ActionForm action={createJobTitleAction} className="grid items-end gap-3 md:grid-cols-[1fr_2fr_auto]">
          <TextField name="title" label="عنوان" placeholder="مثلاً Social Media Manager" required />
          <TextField name="description" label="توضیح" />
          <SubmitButton>افزودن</SubmitButton>
        </ActionForm>
      </Card>

      {titles.length === 0 ? <EmptyState title="هنوز عنوان شغلی تعریف نشده است." /> : (
        <div className="space-y-3">
          {titles.map((t) => (
            <Card key={t.id}>
              <ActionForm action={updateJobTitleAction.bind(null, t.id)} className="grid items-end gap-3 md:grid-cols-[1fr_2fr_auto_auto]">
                <TextField name="title" label="عنوان" defaultValue={t.title} required />
                <TextField name="description" label="توضیح" defaultValue={t.description} />
                <div className="pb-2"><Checkbox name="is_active" label="فعال" defaultChecked={t.is_active} /></div>
                <SubmitButton variant="secondary">ذخیره</SubmitButton>
              </ActionForm>
              <div className="mt-3 flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-500">{t.member_count ? `${toPersianDigits(t.member_count)} عضو` : "بدون عضو"} {!t.is_active && <Badge>غیرفعال</Badge>}</span>
                {t.member_count === 0 && (
                  <ActionForm action={deleteJobTitleAction.bind(null, t.id)} confirm={`عنوان «${t.title}» حذف شود؟`}>
                    <button type="submit" className="text-sm text-accent hover:underline">حذف</button>
                  </ActionForm>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
