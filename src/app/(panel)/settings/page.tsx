import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { getSettings } from "@/lib/repo/settings";
import { saveSettingsAction } from "./actions";

export default async function SettingsPage() {
  await requireAdmin();
  const s = await getSettings(getDb());
  const deploy: [string, string | null][] = [
    ["آدرس پنل (APP_URL)", env.appUrl],
    ["نام کاربری ربات (TELEGRAM_BOT_USERNAME)", env.telegramBotUsername ? `@${env.telegramBotUsername}` : null],
    ["منطقه زمانی", s.timezone],
  ];
  return (
    <>
      <PageHeader title="تنظیمات" description="نام‌ها، رنگ‌ها و تنظیمات دعوت‌نامه. همه تغییرات در تاریخچه ثبت می‌شود." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="سازمان و برند" className="lg:col-span-2">
          <ActionForm action={saveSettingsAction} className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <TextField name="org_name" label="نام سازمان" defaultValue={s.org_name} />
              <TextField name="product_name" label="نام محصول" defaultValue={s.product_name} />
              <TextField name="panel_name" label="نام پنل" defaultValue={s.panel_name} />
              <TextField name="bot_display_name" label="نام نمایشی ربات" defaultValue={s.bot_display_name} />
              <TextField name="logo_url" label="آدرس لوگو" dir="ltr" defaultValue={s.logo_url} hint="اختیاری، https" />
              <TextField name="invitation_ttl_hours" label="اعتبار لینک دعوت (ساعت)" dir="ltr" defaultValue={String(s.invitation_ttl_hours)} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <TextField name="color_primary" label="رنگ اصلی" dir="ltr" defaultValue={s.brand_colors.primary} />
              <TextField name="color_secondary" label="رنگ دوم" dir="ltr" defaultValue={s.brand_colors.secondary} />
              <TextField name="color_dark" label="رنگ تیره" dir="ltr" defaultValue={s.brand_colors.dark} />
              <TextField name="color_accent" label="رنگ تأکیدی" dir="ltr" defaultValue={s.brand_colors.accent} />
            </div>
            <SubmitButton>ذخیره تنظیمات</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="استقرار">
          <dl className="space-y-3 text-sm">
            {deploy.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="ltr text-start">{value ?? <span className="text-accent">تنظیم نشده</span>}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-slate-500">این مقادیر از متغیرهای محیطی Vercel خوانده می‌شوند و توکن‌ها هرگز در پنل نمایش داده نمی‌شوند.</p>
        </Card>
      </div>
    </>
  );
}
