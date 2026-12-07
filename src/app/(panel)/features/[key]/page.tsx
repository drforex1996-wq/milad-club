import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, Checkbox, SelectField, SubmitButton } from "@/components/form";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getFeature } from "@/lib/features/registry";
import { listJobTitles } from "@/lib/repo/catalog";
import { listAssignments, listFeatures } from "@/lib/repo/features";
import { memberOptions } from "@/lib/repo/members";
import { addAssignmentAction, removeAssignmentAction } from "../actions";

export default async function FeatureDetailPage({ params }: { params: Promise<{ key: string }> }) {
  await requireAdmin();
  const { key } = await params;
  const def = getFeature(key);
  if (!def) notFound();
  const db = getDb();
  const [features, assignments, titles, members] = await Promise.all([
    listFeatures(db), listAssignments(db, key), listJobTitles(db), memberOptions(db),
  ]);
  const f = features.find((x) => x.key === key);
  if (!f) notFound();

  return (
    <>
      <PageHeader title={f.name_fa} description={f.description_fa}
        actions={<Link href="/features" className="text-sm text-slate-500 hover:underline">بازگشت</Link>} />

      <Card className="mb-6">
        <p className="text-sm">
          مقدار سازمانی: {f.enabled ? <Badge tone="green">فعال</Badge> : <Badge>غیرفعال</Badge>}
        </p>
        <p className="mt-2 text-sm text-slate-500">
          برای «فعال فقط برای افراد منتخب»، مقدار سازمانی را غیرفعال بگذارید و برای افراد یا عنوان‌های شغلی موردنظر «فعال» ثبت کنید.
          برای «فعال برای همه به‌جز چند نفر»، برعکس عمل کنید.
        </p>
      </Card>

      {f.is_core ? (
        <EmptyState title="قابلیت‌های پایه‌ای برای همه فعال‌اند و تنظیم جداگانه ندارند." />
      ) : (
        <>
          <Card title="افزودن تنظیم جداگانه" className="mb-6">
            <ActionForm action={addAssignmentAction.bind(null, key)} className="grid items-end gap-3 md:grid-cols-[2fr_auto_auto]">
              <SelectField name="target" label="عنوان شغلی یا عضو" emptyLabel="— انتخاب کنید —" options={[
                ...titles.map((t) => ({ value: `job_title:${t.id}`, label: `عنوان شغلی: ${t.title}` })),
                ...members.map((m) => ({ value: `user:${m.id}`, label: `عضو: ${m.full_name}` })),
              ]} />
              <div className="pb-2"><Checkbox name="enabled" label="فعال باشد" defaultChecked /></div>
              <SubmitButton>ثبت</SubmitButton>
            </ActionForm>
          </Card>

          <Card title="تنظیم‌های جداگانه">
            {assignments.length === 0 ? <p className="text-sm text-slate-500">تنظیم جداگانه‌ای وجود ندارد؛ مقدار سازمانی برای همه اعمال می‌شود.</p> : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {assignments.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>
                      <span className="text-slate-500">{a.target_type === "user" ? "عضو" : "عنوان شغلی"}: </span>
                      {a.target_type === "user" ? <Link href={`/members/${a.target_id}`} className="hover:text-brand">{a.target_name}</Link> : a.target_name}
                    </span>
                    <span className="flex items-center gap-3">
                      {a.enabled ? <Badge tone="green">فعال</Badge> : <Badge tone="red">غیرفعال</Badge>}
                      <ActionForm action={removeAssignmentAction.bind(null, key, a.id)}>
                        <button type="submit" className="text-xs text-accent hover:underline">حذف</button>
                      </ActionForm>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
      {def.dependsOn.length > 0 && <p className="mt-4 text-xs text-slate-500">این قابلیت برای هر فرد فقط وقتی اجرا می‌شود که پیش‌نیازهایش هم برای او فعال باشند.</p>}
    </>
  );
}
