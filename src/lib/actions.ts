import { DomainError, friendlyDbError } from "./errors";

/** State returned by server actions to forms (see components/form.tsx). */
export type FormState = {
  ok: boolean;
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string | string[]>;
  data?: Record<string, string>;
} | null;

/** FormData → plain record; repeated keys (checkbox groups) become arrays. */
export function formToRecord(fd: FormData): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of fd.entries()) {
    if (typeof value !== "string" || key.startsWith("$ACTION")) continue;
    const prev = out[key];
    if (prev === undefined) out[key] = value;
    else out[key] = Array.isArray(prev) ? [...prev, value] : [prev, value];
  }
  return out;
}

/** Converts thrown errors into a safe message. Unknown errors are logged, not shown. */
export function errorState(err: unknown, values?: Record<string, string | string[]>): FormState {
  if (err instanceof DomainError) return { ok: false, message: err.message, values };
  const friendly = friendlyDbError(err);
  if (friendly) return { ok: false, message: friendly, values };
  console.error("[action]", err);
  return { ok: false, message: "خطای غیرمنتظره‌ای رخ داد. دوباره تلاش کنید.", values };
}
