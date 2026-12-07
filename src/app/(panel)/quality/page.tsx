import Link from "next/link";
import { ActionForm, Checkbox, SubmitButton, TextField } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Card, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listCriteria } from "@/lib/repo/quality";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { criterionAction } from "../approvals/actions";

export default async function QualityPage() {
  await requireAdmin();
  if (!(await moduleOn("quality_scoring"))) return <><PageHeader title="امتیاز کیفیت" /><ModuleOff name="امتیاز کیفیت" /></>;
  const db = getDb();
  const [criteria, recent] = await Promise.all([
    listCriteria(db),
    db.query<{ content_id: string; title: string; version_no: number | null; evaluator: string; score: number; mode: string; created_at: string }>(
      `select s.content_id, c.title, v.version_no, u.full_name as evaluator, s.score::float8 as score, s.mode, s.created_at
         from quality_scores s join content_items c on c.id = s.content_id join users u on u.id = s.evaluator_id left join content_versions v on v.id = s.version_id
        order by s.created_at desc limit 50`),
  ]);
  return (
    <>
      <PageHeader title="امتیاز کیفیت" description="مقیاس ۱ تا ۱۰. امتیازدهی کلی یا چندمعیاره (میانگین وزنی). امتیاز ثبت‌نشده صفر حساب نمی‌شود. امتیاز هر محتوا بر اساس سهم مشارکت به تولیدکنندگان نسبت داده می‌شود." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="معیارها و وزن‌ها">
          <div className="space-y-2">
            {criteria.map((c) => (
              <ActionForm key={c.id} action={criterionAction.bind(null, c.id)} className="grid grid-cols-[1fr_2fr_1fr_1fr_auto_auto] items-end gap-2">
                <TextField name="key" label="کلید" dir="ltr" defaultValue={c.key} />
                <TextField name="name" label="نام" defaultValue={c.name} />
                <TextField name="weight" label="وزن" dir="ltr" defaultValue={String(c.weight)} />
                <TextField name="sort_order" label="ترتیب" dir="ltr" defaultValue={String(c.sort_order)} />
                <div className="pb-2"><Checkbox name="is_active" label="فعال" defaultChecked={c.is_active} /></div>
                <SubmitButton variant="secondary">ذخیره</SubmitButton>
              </ActionForm>
            ))}
            <ActionForm action={criterionAction.bind(null, null)} className="grid grid-cols-[1fr_2fr_1fr_1fr_auto_auto] items-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <TextField name="key" label="کلید" dir="ltr" />
              <TextField name="name" label="معیار جدید" />
              <TextField name="weight" label="وزن" dir="ltr" defaultValue="1" />
              <TextField name="sort_order" label="ترتیب" dir="ltr" defaultValue="99" />
              <div className="pb-2"><Checkbox name="is_active" label="فعال" defaultChecked /></div>
              <SubmitButton>افزودن</SubmitButton>
            </ActionForm>
          </div>
        </Card>
        <Card title="آخرین امتیازها">
          <table className={tableCls.table}>
            <thead><tr>{["محتوا", "نسخه", "ارزیاب", "امتیاز", "زمان"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
            <tbody>
              {recent.map((r, i) => (
                <tr key={i}>
                  <td className={tableCls.td}><Link href={`/calendar/${r.content_id}`} className="hover:text-brand">{r.title}</Link></td>
                  <td className={tableCls.td}>{r.version_no ? toPersianDigits(r.version_no) : "—"}</td>
                  <td className={tableCls.td}>{r.evaluator}</td>
                  <td className={tableCls.td}>{toPersianDigits(r.score)}{r.mode === "criteria" && <span className="text-xs text-slate-500"> (چندمعیاره)</span>}</td>
                  <td className={`${tableCls.td} text-xs`}>{formatJalali(r.created_at, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </>
  );
}
