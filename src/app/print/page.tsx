import { redirect } from "next/navigation";
import { currentAdmin } from "@/lib/auth/session";
import { isIsoDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { buildExport, EXPORT_TYPES, type ExportType } from "@/lib/export/datasets";
import { isUuid } from "@/lib/members/validation";
import { getSettings } from "@/lib/repo/settings";
import { formatJalali } from "@/lib/time";
import { PrintButton } from "./print-button";

export const metadata = { title: "چاپ گزارش" };

/** Print-optimised report; the browser's "Save as PDF" produces the PDF with correct Persian text. */
export default async function PrintPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await currentAdmin())) redirect("/login");
  const sp = await searchParams;
  const type = sp.type as ExportType;
  if (!EXPORT_TYPES.some((t) => t.value === type) || !isIsoDate(sp.from) || !isIsoDate(sp.to)) redirect("/exports");
  const db = getDb();
  const [{ title, sheets }, settings] = await Promise.all([
    buildExport(db, type, { from: sp.from!, to: sp.to!, userId: isUuid(sp.user) ? sp.user : undefined, campaignId: isUuid(sp.campaign) ? sp.campaign : undefined, platformId: isUuid(sp.platform) ? sp.platform : undefined }),
    getSettings(db),
  ]);
  return (
    <main className="mx-auto max-w-5xl bg-white p-8 text-black print:p-0">
      <style>{`@page { size: A4; margin: 14mm; } @media print { .no-print { display: none } body { background: white } table { page-break-inside: auto } tr { page-break-inside: avoid } }`}</style>
      <div className="no-print mb-6 flex justify-between"><PrintButton /><a href="/exports" className="text-sm text-slate-500">بازگشت</a></div>
      <header className="mb-6 border-b-2 border-brand pb-3">
        <div className="text-sm text-slate-600">{settings.org_name} — {settings.panel_name}</div>
        <h1 className="text-xl font-bold">{EXPORT_TYPES.find((t) => t.value === type)?.label}</h1>
        <div className="text-sm">{formatJalali(`${sp.from}T12:00:00Z`)} تا {formatJalali(`${sp.to}T12:00:00Z`)} · تهیه: {formatJalali(new Date(), true)}</div>
      </header>
      {sheets.map((s) => (
        <section key={s.name} className="mb-8">
          <h2 className="mb-2 font-semibold">{s.name}</h2>
          {s.rows.length <= 1 ? <p className="text-sm text-slate-500">داده‌ای وجود ندارد.</p> : (
            <table className="w-full border-collapse text-xs">
              <thead><tr>{s.rows[0].map((h, i) => <th key={i} className="border border-slate-300 bg-slate-100 p-1.5 text-start">{h}</th>)}</tr></thead>
              <tbody>{s.rows.slice(1).map((r, i) => <tr key={i}>{s.rows[0].map((_, j) => <td key={j} className="border border-slate-300 p-1.5">{typeof r[j] === "number" ? (r[j] as number).toLocaleString("fa-IR") : r[j] ?? ""}</td>)}</tr>)}</tbody>
            </table>
          )}
        </section>
      ))}
      <footer className="mt-8 text-xs text-slate-500">{title} · شاخص‌ها بر پایه داده‌های ثبت‌شده در سیستم است؛ داده ناموجود صفر حساب نمی‌شود.</footer>
    </main>
  );
}
