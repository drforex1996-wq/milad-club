"use client";

import { createContext, useActionState, useContext, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { FormState } from "@/lib/actions";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const StateCtx = createContext<FormState>(null);

/**
 * Form bound to a server action. Shows the result message, field errors,
 * and keeps typed values after a failed submit (React resets forms after
 * an action, so defaults come from the returned values).
 */
export function ActionForm({ action, children, className, confirm }: {
  action: Action;
  children: ReactNode;
  className?: string;
  /** Asks for confirmation before submitting. */
  confirm?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  return (
    <StateCtx.Provider value={state}>
      <form
        action={formAction}
        className={className}
        onSubmit={confirm ? (e) => { if (!window.confirm(confirm)) e.preventDefault(); } : undefined}
      >
        {state?.message && (
          <div role="status" className={`mb-4 rounded-lg border px-3 py-2 text-sm ${state.ok
            ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
            : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"}`}>
            {state.message}
          </div>
        )}
        {children}
      </form>
    </StateCtx.Provider>
  );
}

export function useFormResult(): FormState {
  return useContext(StateCtx);
}

function useField(name: string, fallback: string | string[] | undefined) {
  const state = useContext(StateCtx);
  const value = state?.values && name in state.values ? state.values[name] : fallback;
  return { error: state?.errors?.[name], value };
}

const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900";

export function Label({ htmlFor, children, hint }: { htmlFor?: string; children: ReactNode; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
      {children}
      {hint && <span className="ms-1 text-xs font-normal text-slate-500">({hint})</span>}
    </label>
  );
}

function ErrorText({ error }: { error?: string }) {
  return error ? <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p> : null;
}

export function TextField({ name, label, defaultValue, type = "text", hint, required, dir, placeholder, autoComplete }: {
  name: string; label: string; defaultValue?: string | null; type?: string; hint?: string; required?: boolean;
  dir?: "ltr" | "rtl"; placeholder?: string; autoComplete?: string;
}) {
  const { error, value } = useField(name, defaultValue ?? "");
  return (
    <div>
      <Label htmlFor={name} hint={hint}>{label}</Label>
      <input id={name} name={name} type={type} defaultValue={value as string} required={required} dir={dir}
        placeholder={placeholder} autoComplete={autoComplete} aria-invalid={!!error} className={inputCls} />
      <ErrorText error={error} />
    </div>
  );
}

export function TextArea({ name, label, defaultValue, rows = 3, hint }: {
  name: string; label: string; defaultValue?: string | null; rows?: number; hint?: string;
}) {
  const { error, value } = useField(name, defaultValue ?? "");
  return (
    <div>
      <Label htmlFor={name} hint={hint}>{label}</Label>
      <textarea id={name} name={name} rows={rows} defaultValue={value as string} aria-invalid={!!error} className={inputCls} />
      <ErrorText error={error} />
    </div>
  );
}

export function SelectField({ name, label, defaultValue, options, emptyLabel }: {
  name: string; label: string; defaultValue?: string | null; options: { value: string; label: string }[]; emptyLabel?: string;
}) {
  const { error, value } = useField(name, defaultValue ?? "");
  return (
    <div>
      <Label htmlFor={name}>{label}</Label>
      <select id={name} name={name} defaultValue={value as string} aria-invalid={!!error} className={inputCls}>
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ErrorText error={error} />
    </div>
  );
}

export function CheckboxGroup({ name, label, options, defaultValues }: {
  name: string; label: string; options: { value: string; label: string }[]; defaultValues: string[];
}) {
  const { error, value } = useField(name, defaultValues);
  const selected = new Set(Array.isArray(value) ? value : value ? [value] : []);
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-slate-700 dark:text-slate-300">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand/10 dark:border-slate-700">
            <input type="checkbox" name={name} value={o.value} defaultChecked={selected.has(o.value)} className="accent-brand" />
            {o.label}
          </label>
        ))}
      </div>
      <ErrorText error={error} />
    </fieldset>
  );
}

export function Checkbox({ name, label, defaultChecked, hint }: { name: string; label: string; defaultChecked?: boolean; hint?: string }) {
  const { value } = useField(name, defaultChecked ? "on" : "");
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={value === "on"} className="mt-0.5 accent-brand" />
      <span>
        {label}
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

export function SubmitButton({ children, variant = "primary" }: { children: ReactNode; variant?: "primary" | "danger" | "secondary" }) {
  const { pending } = useFormStatus();
  const cls = {
    primary: "bg-brand text-white hover:bg-brand/90",
    danger: "bg-accent text-white hover:bg-accent/90",
    secondary: "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100",
  }[variant];
  return (
    <button type="submit" disabled={pending} className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-60 ${cls}`}>
      {pending ? "در حال انجام…" : children}
    </button>
  );
}

export function MultiSelect({ name, label, options, defaultValues, hint }: {
  name: string; label: string; options: { value: string; label: string }[]; defaultValues: string[]; hint?: string;
}) {
  const { error, value } = useField(name, defaultValues);
  const selected = Array.isArray(value) ? value : value ? [value] : [];
  return (
    <div>
      <Label htmlFor={name} hint={hint}>{label}</Label>
      <select id={name} name={name} multiple defaultValue={selected} size={Math.min(6, Math.max(3, options.length))} className={inputCls}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ErrorText error={error} />
    </div>
  );
}
