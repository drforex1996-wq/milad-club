"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/lib/actions";

export function InvitePanel({ issue, revoke, hasOpen }: {
  issue: (prev: FormState) => Promise<FormState>;
  revoke: (prev: FormState) => Promise<FormState>;
  hasOpen: boolean;
}) {
  const [issued, issueAction, issuing] = useActionState(issue, null);
  const [revoked, revokeAction, revoking] = useActionState(revoke, null);
  const [copied, setCopied] = useState(false);
  const link = issued?.ok ? issued.data?.link : undefined;
  const state = revoked ?? issued;

  return (
    <div className="space-y-3">
      {state?.message && (
        <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"}`}>
          {state.message}
        </p>
      )}
      {link && !revoked && (
        <div className="flex items-center gap-2">
          <input readOnly value={link} dir="ltr" onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
            onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>
            {copied ? "کپی شد" : "کپی"}
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <form action={issueAction}>
          <button disabled={issuing} className="rounded-lg bg-brand px-4 py-2 text-sm text-white disabled:opacity-60">
            {issuing ? "در حال ساخت…" : hasOpen ? "ساخت لینک جدید (لینک قبلی باطل می‌شود)" : "ساخت لینک دعوت"}
          </button>
        </form>
        {(hasOpen || link) && (
          <form action={revokeAction}>
            <button disabled={revoking} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-60 dark:border-slate-700">
              ابطال دعوت‌نامه
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
