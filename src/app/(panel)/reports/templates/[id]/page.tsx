import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { listJobTitles } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import { getQuestions, getTemplate } from "@/lib/repo/reports";
import { deleteTemplateAction, saveQuestionsAction, saveTemplateAction } from "../../actions";
import { TemplateMetaForm } from "../template-meta";
import { QuestionsEditor } from "./questions-editor";

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const template = await getTemplate(db, id);
  if (!template) notFound();
  const [questions, titles, people] = await Promise.all([getQuestions(db, id), listJobTitles(db), memberOptions(db)]);
  return (
    <>
      <PageHeader title={template.title} actions={<Link href="/reports/templates" className="text-sm text-slate-500 hover:underline">بازگشت</Link>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="سؤال‌ها" className="lg:col-span-2">
          <QuestionsEditor save={saveQuestionsAction.bind(null, id)}
            initial={questions.map((q) => ({ key: q.key, text: q.text, type: q.type, required: q.required, options: q.options, rules: q.rules, allowOther: q.allow_other }))} />
          {template.kind === "checkout" && <p className="mt-3 text-xs text-slate-500">سؤال «task_review» وظایف باز هر عضو را با دکمه نشان می‌دهد. پاسخ «بله» به need_help برای مدیر ارسال می‌شود.</p>}
        </Card>
        <div className="space-y-6">
          <Card title="تنظیمات فرم">
            <TemplateMetaForm action={saveTemplateAction.bind(null, id)} template={template} titles={titles} people={people} submitLabel="ذخیره" />
          </Card>
          {template.kind === "custom" && (
            <Card title="حذف فرم">
              <ActionForm action={deleteTemplateAction.bind(null, id)} confirm="این فرم حذف شود؟ پاسخ‌های قبلی حفظ می‌شوند.">
                <SubmitButton variant="danger">حذف</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
