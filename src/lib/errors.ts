/** An error whose message is safe to show to an admin (Persian). */
export class DomainError extends Error {
  constructor(message: string, readonly code = "domain_error") {
    super(message);
    this.name = "DomainError";
  }
}

/** Map well-known Postgres constraint violations to readable Persian messages. */
export function friendlyDbError(err: unknown): string | null {
  const e = err as { code?: string; constraint_name?: string; constraint?: string; message?: string };
  const constraint = e?.constraint_name ?? e?.constraint ?? e?.message ?? "";
  if (e?.code === "23505" || /duplicate key/.test(e?.message ?? "")) {
    if (constraint.includes("users_email")) return "این ایمیل قبلاً برای عضو دیگری ثبت شده است.";
    if (constraint.includes("job_titles_title")) return "عنوان شغلی تکراری است.";
    if (constraint.includes("platforms_key")) return "کلید پلتفرم تکراری است.";
    if (constraint.includes("feature_assignments")) return "برای این هدف قبلاً تنظیم جداگانه ثبت شده است.";
    return "این مقدار تکراری است.";
  }
  if (e?.code === "23503" || /foreign key/.test(e?.message ?? "")) return "یکی از موارد انتخاب‌شده وجود ندارد.";
  return null;
}
