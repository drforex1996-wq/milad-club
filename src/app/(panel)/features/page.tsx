import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { CURRENT_PHASE, dependents } from "@/lib/features/registry";
import { listFeatures, type FeatureRow } from "@/lib/repo/features";
import { toPersianDigits } from "@/lib/time";
import { toggleFeatureAction } from "./actions";

const CATEGORY: Record<string, string> = {
  core: "پایه و امنیتی", operations: "عملیات روزانه", content: "محتوا", reports: "گزارش‌ها", ai: "هوش مصنوعی",
};

function FeatureCard({ f, names }: { f: FeatureRow; names: Map<string, string> }) {
  const blockedBy = f.enabled && !f.effective ? f.depends_on.filter((d) => d) : [];
  const deps = dependents(f.key).map((k) => names.get(k) ?? k);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{f.name_fa}</h3>
            {f.is_core ? <Badge tone="blue">همیشه فعال</Badge>
              : f.effective ? <Badge tone="green">فعال</Badge>
              : f.enabled ? <Badge tone="amber">منتظر پیش‌نیاز</Badge>
              : <Badge>غیرفعال</Badge>}
            {f.phase > CURRENT_PHASE && <Badge tone="gray">راه‌اندازی در فاز {toPersianDigits(f.phase)}</Badge>}
          </div>
          <p className="mt-1 text-sm text-slate-500">{f.description_fa}</p>
          <div className="mt-2 space-y-0.5 text-xs text-slate-500">
            {f.depends_on.length > 0 && <p>پیش‌نیاز: {f.depends_on.map((d) => names.get(d) ?? d).join("، ")}</p>}
            {blockedBy.length > 0 && <p className="text-amber-700 dark:text-amber-400">تا فعال شدن پیش‌نیازها اجرا نمی‌شود.</p>}
            {deps.length > 0 && <p>وابسته‌ها: {deps.join("، ")}</p>}
            {!f.is_core && (
              <p>
                <Link href={`/features/${f.key}`} className="text-brand hover:underline">
                  تنظیم برای عنوان شغلی یا فرد{f.assignment_count ? ` (${toPersianDigits(f.assignment_count)})` : ""}
                </Link>
              </p>
            )}
          </div>
        </div>
        {!f.is_core && (
          <ActionForm action={toggleFeatureAction.bind(null, f.key, !f.enabled)}
            confirm={f.enabled
              ? `«${f.name_fa}» برای کل سازمان غیرفعال شود؟${deps.length ? `\nقابلیت‌های وابسته نیز متوقف می‌شوند: ${deps.join("، ")}` : ""}\nاطلاعات قبلی حذف نمی‌شود.`
              : undefined}>
            <SubmitButton variant={f.enabled ? "secondary" : "primary"}>{f.enabled ? "غیرفعال‌سازی" : "فعال‌سازی"}</SubmitButton>
          </ActionForm>
        )}
      </div>
    </Card>
  );
}

export default async function FeaturesPage() {
  await requireAdmin();
  const features = await listFeatures(getDb());
  const names = new Map(features.map((f) => [f.key, f.name_fa]));
  const groups = Object.keys(CATEGORY).map((c) => [c, features.filter((f) => f.category === c)] as const).filter(([, l]) => l.length);

  return (
    <>
      <PageHeader title="مرکز مدیریت قابلیت‌ها"
        description="روشن و خاموش کردن ماژول‌ها بدون تغییر کد. غیرفعال‌سازی، اطلاعات تاریخی را حذف نمی‌کند و با فعال‌سازی دوباره قابل استفاده است." />
      <div className="mb-6 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100">
        ترتیب اعمال: تنظیم فرد ← تنظیم عنوان شغلی ← تنظیم سازمانی. یک قابلیت فقط وقتی اجرا می‌شود که همه پیش‌نیازهایش هم فعال باشند.
        قابلیت‌هایی که برچسب «فاز» دارند، هنوز در این نسخه ساخته نشده‌اند؛ وضعیت آن‌ها ذخیره می‌شود و با انتشار فاز مربوط اعمال خواهد شد.
      </div>
      <div className="space-y-8">
        {groups.map(([cat, list]) => (
          <section key={cat}>
            <h2 className="mb-3 text-sm font-semibold text-slate-600 dark:text-slate-400">{CATEGORY[cat]}</h2>
            <div className="space-y-3">{list.map((f) => <FeatureCard key={f.key} f={f} names={names} />)}</div>
          </section>
        ))}
      </div>
    </>
  );
}
