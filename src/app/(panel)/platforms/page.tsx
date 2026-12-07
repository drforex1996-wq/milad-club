import { ActionForm, Checkbox, SubmitButton, TextField } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listPlatforms } from "@/lib/repo/catalog";
import { toPersianDigits } from "@/lib/time";
import { createPlatformAction, updatePlatformAction } from "./actions";

export default async function PlatformsPage() {
  await requireAdmin();
  const platforms = await listPlatforms(getDb());
  return (
    <>
      <PageHeader title="پلتفرم‌ها" description="پلتفرم‌های انتشار. غیرفعال کردن، سوابق را حذف نمی‌کند. پلتفرم‌های جدید در گزارش‌ها به‌صورت خودکار لحاظ می‌شوند." />

      <Card title="پلتفرم جدید" className="mb-6">
        <ActionForm action={createPlatformAction} className="grid items-end gap-3 md:grid-cols-[2fr_1fr_auto]">
          <TextField name="name" label="نام" placeholder="مثلاً روبیکا" required />
          <TextField name="key" label="کلید انگلیسی" dir="ltr" placeholder="rubika" required />
          <SubmitButton>افزودن</SubmitButton>
        </ActionForm>
      </Card>

      <div className="space-y-3">
        {platforms.map((p) => (
          <Card key={p.id}>
            <ActionForm action={updatePlatformAction.bind(null, p.id)} className="grid items-end gap-3 md:grid-cols-[2fr_1fr_auto_auto]">
              <TextField name="name" label="نام" defaultValue={p.name} required />
              <TextField name="sort_order" label="ترتیب نمایش" dir="ltr" defaultValue={String(p.sort_order)} />
              <div className="pb-2"><Checkbox name="is_active" label="فعال" defaultChecked={p.is_active} /></div>
              <SubmitButton variant="secondary">ذخیره</SubmitButton>
            </ActionForm>
            <p className="mt-2 text-xs text-slate-500">
              کلید: <code className="ltr">{p.key}</code> · {p.member_count ? `${toPersianDigits(p.member_count)} مسئول` : "بدون مسئول"}
            </p>
          </Card>
        ))}
      </div>
    </>
  );
}
