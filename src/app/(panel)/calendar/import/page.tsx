import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { CSV_TEMPLATE } from "@/lib/calendar/csv";
import { ImportForm } from "./import-form";

export default async function ImportPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="ورود تقویم از Excel یا CSV"
        description="در Excel از «Save As → CSV UTF-8» استفاده کنید. ستون‌های لازم: عنوان (title) و تاریخ (date)؛ تاریخ شمسی یا میلادی پذیرفته می‌شود. پلتفرم‌ها را با | جدا کنید." />
      <Card>
        <ImportForm template={CSV_TEMPLATE} />
      </Card>
      <p className="mt-4 text-xs text-slate-500">
        ردیف تکراری (همان عنوان و تاریخ) وارد نمی‌شود. افراد با نام کامل، ایمیل یا نام کاربری تلگرام شناسایی می‌شوند. هیچ داده‌ای تا تأیید پیش‌نمایش ثبت نمی‌شود.
      </p>
    </>
  );
}
