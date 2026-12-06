import Link from "next/link";
import { Badge, Card, PageHeader, tableCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listJobTitles } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import { listTemplates } from "@/lib/repo/reports";
import { toPersianDigits, weekdayLabels } from "@/lib/time";
import { saveTemplateAction } from "../actions";
import { TemplateMetaForm } from "./template-meta";

const kindLabel = { checkout: "پایان روز", midday: "میان‌روز", custom: "اختصاصی" } as const;

export default async function TemplatesPage() {
  await requireAdmin();
  const db = getDb();
  const [templates, titles, people] = await Promise.all([listTemplates(db), listJobTitles(db), memberOptions(db)]);
  return (
    <>
      <PageHeader title="فرم‌های گزارش" description="بدون تغییر کد فرم بسازید: سؤال‌ها، نوع پاسخ، منطق شرطی، گیرندگان و زمان ارسال." />
      <div className={`${tableCls.wrap} mb-6`}>
        <table className={tableCls.table}>
          <thead><tr>{["فرم", "نوع", "گیرندگان", "روزها", "ساعت ارسال", "سؤال‌ها", "وضعیت"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {templates.map((t) => (
              <tr key={t.id}>
                <td className={tableCls.td}><Link href={`/reports/templates/${t.id}`} className="font-medium hover:text-brand">{t.title}</Link></td>
                <td className={tableCls.td}>{kindLabel[t.kind]}</td>
                <td className={`${tableCls.td} text-xs`}>{t.job_title_ids.length || t.user_ids.length ? `${toPersianDigits(t.job_title_ids.length)} عنوان، ${toPersianDigits(t.user_ids.length)} نفر` : "همه اعضا"}</td>
                <td className={`${tableCls.td} text-xs`}>{t.days ? weekdayLabels(t.days) : "روزهای کاری هر عضو"}</td>
                <td className={tableCls.td}>{t.kind === "custom" ? (t.send_time ? <span className="ltr">{t.send_time}</span> : "دستی از منوی ربات") : "طبق اتوماسیون"}</td>
                <td className={tableCls.td}>{toPersianDigits(t.question_count)}</td>
                <td className={tableCls.td}>{t.is_active ? <Badge tone="green">فعال</Badge> : <Badge>غیرفعال</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Card title="فرم اختصاصی جدید">
        <TemplateMetaForm action={saveTemplateAction.bind(null, null)} titles={titles} people={people} submitLabel="ساخت فرم" />
      </Card>
    </>
  );
}
