"use client";

import { ActionForm, SubmitButton, TextArea, useFormResult } from "@/components/form";
import { askAction } from "./actions";

function Answer() {
  const r = useFormResult();
  if (!r?.ok || !r.data?.answer) return null;
  return (
    <div className="mt-4 rounded-lg border border-slate-200 p-3 text-sm leading-7 dark:border-slate-700">
      <p className="mb-2 font-medium">{r.data.question}</p>
      <p className="whitespace-pre-line">{r.data.answer}</p>
      <p className="mt-2 text-xs text-slate-500">پاسخ فقط بر پایه داده‌های ثبت‌شده است، مبنای تصمیم قطعی نیست و دستیار هیچ تغییری در سیستم اعمال نمی‌کند.</p>
    </div>
  );
}

export function AskForm({ examples }: { examples: string[] }) {
  return (
    <ActionForm action={askAction}>
      <TextArea name="question" label="سؤال" rows={2} hint={`نمونه: ${examples.slice(0, 3).join(" · ")}`} />
      <div className="mt-3"><SubmitButton>بپرس</SubmitButton></div>
      <Answer />
    </ActionForm>
  );
}
