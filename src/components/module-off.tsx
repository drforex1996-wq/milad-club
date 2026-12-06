import Link from "next/link";

export function ModuleOff({ name }: { name: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center dark:border-slate-700">
      <p className="font-medium">ماژول «{name}» غیرفعال است.</p>
      <p className="mt-2 text-sm text-slate-500">
        اطلاعات قبلی حفظ شده است. برای فعال‌سازی به <Link href="/features" className="text-brand underline">مرکز مدیریت قابلیت‌ها</Link> بروید.
      </p>
    </div>
  );
}
