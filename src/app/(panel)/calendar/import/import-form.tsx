"use client";

import { useActionState } from "react";
import { importAction, type ImportState } from "../actions";

const tone = { new: "text-emerald-700", duplicate: "text-amber-700", error: "text-red-700" } as const;
const label = { new: "جدید", duplicate: "تکراری", error: "خطا" } as const;

export function ImportForm({ template }: { template: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importAction, null);
  const preview = state?.preview;
  return (
    <div className="space-y-4">
      <form action={action} className="space-y-3">
        <input type="file" name="file" accept=".csv,text/csv" className="block text-sm" />
        <details>
          <summary className="cursor-pointer text-sm text-slate-500">یا متن CSV را اینجا بچسبانید</summary>
          <textarea name="csv" rows={6} dir="ltr" defaultValue={state?.csv ?? ""} className="mt-2 w-full rounded-lg border border-slate-300 p-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900" />
        </details>
        <button disabled={pending} className="rounded-lg bg-brand px-4 py-2 text-sm text-white disabled:opacity-60">{pending ? "در حال بررسی…" : "پیش‌نمایش"}</button>
        <a download="milad-calendar-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent("﻿" + template)}`} className="ms-3 text-sm text-brand hover:underline">دریافت فایل نمونه</a>
      </form>

      {state?.message && <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{state.message}</p>}

      {preview && (
        <div className="space-y-3">
          <p className="text-sm">جدید: <b>{preview.counts.new}</b> · تکراری: <b>{preview.counts.duplicate}</b> · خطا: <b>{preview.counts.error}</b></p>
          {preview.issues.map((i, k) => <p key={k} className="text-sm text-red-700">سطر {i.line}: {i.message}</p>)}
          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-xs dark:bg-slate-800"><th className="p-2 text-start">سطر</th><th className="p-2 text-start">عنوان</th><th className="p-2 text-start">تاریخ</th><th className="p-2 text-start">نتیجه</th></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-2">{r.line}</td><td className="p-2">{r.title}</td><td className="ltr p-2 text-start">{r.date}</td>
                    <td className={`p-2 ${tone[r.status]}`}>{label[r.status]}{r.message ? ` — ${r.message}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {state?.csv && preview.counts.new > 0 && (
            <form action={action}>
              <input type="hidden" name="csv" value={state.csv} />
              <input type="hidden" name="commit" value="1" />
              <button disabled={pending} className="rounded-lg bg-brand px-4 py-2 text-sm text-white disabled:opacity-60">وارد کردن {preview.counts.new} مورد جدید</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
