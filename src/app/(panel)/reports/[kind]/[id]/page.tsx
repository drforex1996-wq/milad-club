import Link from "next/link";
import { notFound } from "next/navigation";
import { ReportView } from "@/components/report-view";
import { ButtonLink, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { getStoredReport } from "@/lib/phase4/reports";

export default async function StoredReportPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  await requireAdmin();
  const { kind, id } = await params;
  if ((kind !== "weekly" && kind !== "monthly") || !isUuid(id)) notFound();
  const r = await getStoredReport(getDb(), kind, id);
  if (!r) notFound();
  const q = `from=${r.data.current.from}&to=${r.data.current.to}`;
  return (
    <>
      <PageHeader title={kind === "weekly" ? "گزارش مدیریتی هفتگی" : "گزارش مدیریتی ماهانه"}
        actions={<>
          <ButtonLink href={`/api/export?type=${kind}&format=xlsx&${q}`} variant="secondary">Excel</ButtonLink>
          <ButtonLink href={`/api/export?type=${kind}&format=csv&${q}`} variant="secondary">CSV</ButtonLink>
          <ButtonLink href={`/print?type=${kind}&${q}`} variant="secondary">PDF / چاپ</ButtonLink>
          <Link href="/reports/weekly" className="self-center text-sm text-slate-500 hover:underline">بازگشت</Link>
        </>} />
      <ReportView data={r.data} />
    </>
  );
}
