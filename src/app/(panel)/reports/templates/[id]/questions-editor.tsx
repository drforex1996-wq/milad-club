"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/lib/actions";
import { QUESTION_TYPES, type QuestionType } from "@/lib/reports/engine";

interface Q {
  key: string; text: string; type: QuestionType; required: boolean;
  options: { value: string; label: string }[]; rules: { when: string; goto: string }[]; allowOther: boolean;
}

const input = "w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

/** Editor for questions, options and conditional jumps. Saved as one JSON payload. */
export function QuestionsEditor({ initial, save }: { initial: Q[]; save: (prev: FormState, fd: FormData) => Promise<FormState> }) {
  const [qs, setQs] = useState<Q[]>(initial);
  const [state, action, pending] = useActionState(save, null);
  const update = (i: number, patch: Partial<Q>) => setQs(qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= qs.length) return;
    const copy = [...qs];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    setQs(copy);
  };
  const choiceTypes: QuestionType[] = ["single", "multi"];
  const answerValues = (q: Q) => (q.type === "yes_no" ? ["yes", "no"] : q.type === "rating" ? ["1", "2", "3", "4", "5"] : q.options.map((o) => o.value));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="questions" value={JSON.stringify(qs)} />
      {state?.message && <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{state.message}</p>}
      {qs.map((q, i) => (
        <div key={i} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">سؤال {(i + 1).toLocaleString("fa-IR")}</span>
            <div className="flex gap-1 text-xs">
              <button type="button" onClick={() => move(i, -1)} className="rounded border px-2 py-0.5">↑</button>
              <button type="button" onClick={() => move(i, 1)} className="rounded border px-2 py-0.5">↓</button>
              <button type="button" onClick={() => setQs(qs.filter((_, j) => j !== i))} className="rounded border border-red-300 px-2 py-0.5 text-red-700">حذف</button>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_3fr_1fr]">
            <label className="text-xs">کلید<input className={`${input} ltr`} value={q.key} onChange={(e) => update(i, { key: e.target.value.toLowerCase() })} /></label>
            <label className="text-xs">متن سؤال<input className={input} value={q.text} onChange={(e) => update(i, { text: e.target.value })} /></label>
            <label className="text-xs">نوع پاسخ
              <select className={input} value={q.type} onChange={(e) => update(i, { type: e.target.value as QuestionType })}>
                {QUESTION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-2 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-1"><input type="checkbox" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} /> اجباری</label>
            {choiceTypes.includes(q.type) && <label className="flex items-center gap-1"><input type="checkbox" checked={q.allowOther} onChange={(e) => update(i, { allowOther: e.target.checked })} /> گزینه «سایر» با امکان تایپ</label>}
          </div>
          {choiceTypes.includes(q.type) && (
            <div className="mt-3">
              <div className="mb-1 text-xs font-medium">گزینه‌ها</div>
              {q.options.map((o, k) => (
                <div key={k} className="mb-1 grid grid-cols-[1fr_2fr_auto] gap-2">
                  <input className={`${input} ltr`} placeholder="value" value={o.value} onChange={(e) => update(i, { options: q.options.map((x, m) => (m === k ? { ...x, value: e.target.value } : x)) })} />
                  <input className={input} placeholder="برچسب" value={o.label} onChange={(e) => update(i, { options: q.options.map((x, m) => (m === k ? { ...x, label: e.target.value } : x)) })} />
                  <button type="button" className="text-xs text-red-700" onClick={() => update(i, { options: q.options.filter((_, m) => m !== k) })}>×</button>
                </div>
              ))}
              <button type="button" className="text-xs text-brand" onClick={() => update(i, { options: [...q.options, { value: `opt${q.options.length + 1}`, label: "" }] })}>+ گزینه</button>
            </div>
          )}
          {q.type !== "task_review" && (
            <div className="mt-3">
              <div className="mb-1 text-xs font-medium">منطق شرطی (اولین قانون منطبق اجرا می‌شود؛ پیش‌فرض: سؤال بعدی)</div>
              {q.rules.map((r, k) => (
                <div key={k} className="mb-1 grid grid-cols-[2fr_2fr_auto] items-center gap-2 text-xs">
                  <select className={input} value={r.when} onChange={(e) => update(i, { rules: q.rules.map((x, m) => (m === k ? { ...x, when: e.target.value } : x)) })}>
                    <option value="*">هر پاسخی</option>
                    <option value="__skipped">رد شدن سؤال</option>
                    {answerValues(q).map((v) => <option key={v} value={v}>اگر پاسخ = {q.options.find((o) => o.value === v)?.label ?? v}</option>)}
                  </select>
                  <select className={input} value={r.goto} onChange={(e) => update(i, { rules: q.rules.map((x, m) => (m === k ? { ...x, goto: e.target.value } : x)) })}>
                    <option value="end">پایان فرم</option>
                    {qs.slice(i + 1).map((t) => <option key={t.key} value={t.key}>برو به: {t.text || t.key}</option>)}
                  </select>
                  <button type="button" className="text-red-700" onClick={() => update(i, { rules: q.rules.filter((_, m) => m !== k) })}>×</button>
                </div>
              ))}
              <button type="button" className="text-xs text-brand" onClick={() => update(i, { rules: [...q.rules, { when: answerValues(q)[0] ?? "*", goto: "end" }] })}>+ قانون</button>
            </div>
          )}
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
          onClick={() => setQs([...qs, { key: `q${qs.length + 1}`, text: "", type: "single", required: true, options: [{ value: "yes", label: "بله" }, { value: "no", label: "خیر" }], rules: [], allowOther: false }])}>
          + سؤال جدید
        </button>
        <button disabled={pending} className="rounded-lg bg-brand px-4 py-2 text-sm text-white disabled:opacity-60">{pending ? "در حال ذخیره…" : "ذخیره سؤال‌ها"}</button>
      </div>
    </form>
  );
}
