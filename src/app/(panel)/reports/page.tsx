import Link from "next/link";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { addDays, isIsoDate, tehranNow } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { normalizeDateInput, toJalaliString } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { describeAnswer, type Question } from "@/lib/reports/engine";
import { listReports, listTemplates } from "@/lib/repo/reports";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { correctAnswerAction } from "./actions";

const statusTone = { submitted: "green", in_progress: "blue", pending: "amber", expired: "gray" } as const;
const statusLabel = { submitted: "ثبت‌شده", in_progress: "نیمه‌کاره", pending: "ثبت‌نشده", expired: "منقضی" } as const;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const today = tehranNow().date;
  const date = isIsoDate(normalizeDateInput(sp.date)) ? normalizeDateInput(sp.date) : today;
  const db = getDb();
  const [templates, reports] = await Promise.all([
    listTemplates(db),
    listReports(db, { date, templateId: isUuid(sp.template) ? sp.template : undefined, status: sp.status && sp.status in statusLabel ? sp.status : undefined }),
  ]);
  const submitted = reports.filter((r) => r.status === "submitted").length;
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

  return (
    <>
      <PageHeader title="گزارش‌های روزانه" description={`${formatJalali(`${date}T12:00:00Z`)} · ${toPersianDigits(submitted)} از ${toPersianDigits(reports.length)} ثبت‌شده`}
        actions={<ButtonLink href="/reports/templates" variant="secondary">فرم‌های گزارش</ButtonLink>} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <input name="date" defaultValue={toJalaliString(date)} dir="ltr" className={sel} aria-label="تاریخ" />
        <select name="template" defaultValue={sp.template ?? ""} className={sel} aria-label="فرم"><option value="">همه فرم‌ها</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
        <select name="status" defaultValue={sp.status ?? ""} className={sel} aria-label="وضعیت"><option value="">همه</option>{Object.entries(statusLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="rounded-lg bg-brand px-3 py-1.5 text-sm text-white">نمایش</button>
        <Link href={`/reports?date=${addDays(date, -1)}`} className="text-sm text-brand">روز قبل</Link>
        <Link href={`/reports?date=${addDays(date, 1)}`} className="text-sm text-brand">روز بعد</Link>
      </form>
      {reports.length === 0 ? <EmptyState title="گزارشی برای این روز ایجاد نشده است." /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {reports.map((r) => (
            <Card key={r.id} title={`${r.user_name} — ${r.title}`} actions={<Badge tone={statusTone[r.status as keyof typeof statusTone]}>{statusLabel[r.status as keyof typeof statusLabel]}</Badge>}>
              {r.answers.length === 0 ? <p className="text-sm text-slate-500">پاسخی ثبت نشده است.</p> : (
                <dl className="space-y-2 text-sm">
                  {r.answers.map((a) => {
                    const q = { id: "", key: a.key, sort_order: 0, text: a.text, type: a.type, required: false, options: a.options, rules: [], allow_other: a.allow_other } as unknown as Question;
                    const v = a.value as Record<string, unknown> | null;
                    return (
                      <div key={a.key}>
                        <dt className="text-xs text-slate-500">{a.text}</dt>
                        <dd>
                          {describeAnswer(q, a.value)}
                          {v && typeof v === "object" && "file_id" in v && <span className="text-xs text-slate-500"> (فایل در تلگرام{v.file_name ? `: ${v.file_name}` : ""})</span>}
                          {(a.type === "text" || a.type === "number" || a.type === "url") && (
                            <details className="mt-1"><summary className="cursor-pointer text-xs text-brand">اصلاح</summary>
                              <ActionForm action={correctAnswerAction.bind(null, r.id, a.key)} className="mt-2 grid grid-cols-2 gap-2">
                                <TextField name="value" label="مقدار جدید" defaultValue={String(a.value ?? "")} />
                                <TextField name="reason" label="دلیل اصلاح" required />
                                <SubmitButton variant="secondary">ثبت اصلاح</SubmitButton>
                              </ActionForm>
                            </details>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
              {r.submitted_at && <p className="mt-3 text-xs text-slate-500">ثبت: {formatJalali(r.submitted_at, true)}</p>}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
