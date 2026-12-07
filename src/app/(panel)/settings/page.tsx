import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { getSettings } from "@/lib/repo/settings";
import { createTelegramClient } from "@/lib/telegram/client";
import { WEBHOOK_PATH, webhookStatus, type WebhookStatus } from "@/lib/telegram/setup";
import { formatJalali } from "@/lib/time";
import { registerWebhookAction, saveSettingsAction } from "./actions";

export default async function SettingsPage() {
  await requireAdmin();
  const s = await getSettings(getDb());
  const deploy: [string, string | null][] = [
    ["آدرس پنل (APP_URL)", env.appUrl],
    ["نام کاربری ربات (TELEGRAM_BOT_USERNAME)", env.telegramBotUsername ? `@${env.telegramBotUsername}` : null],
    ["منطقه زمانی", s.timezone],
  ];
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  let bot: WebhookStatus | null = null;
  let botError: string | null = null;
  if (token) {
    try { bot = await webhookStatus(createTelegramClient(token)); } catch (err) { botError = err instanceof Error ? err.message : String(err); }
  }
  const expectedUrl = env.appUrl ? `${env.appUrl}${WEBHOOK_PATH}` : null;
  const webhookOk = !!bot && !!expectedUrl && bot.url === expectedUrl;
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
        <Card title="اتصال ربات تلگرام" className="lg:col-span-3">
          {!token ? (
            <p className="text-sm text-accent">TELEGRAM_BOT_TOKEN در Vercel تنظیم نشده است.</p>
          ) : botError ? (
            <p className="text-sm text-accent">ارتباط با تلگرام برقرار نشد: {botError}</p>
          ) : bot && (
            <dl className="mb-4 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-slate-500">ربات</dt><dd className="ltr text-start">@{bot.username}{env.telegramBotUsername && env.telegramBotUsername.toLowerCase() !== bot.username.toLowerCase() && <span className="block text-xs text-accent">با TELEGRAM_BOT_USERNAME یکی نیست</span>}</dd></div>
              <div><dt className="text-xs text-slate-500">Webhook</dt><dd>{webhookOk ? <span className="text-green-700 dark:text-green-400">ثبت شده</span> : <span className="text-accent">{bot.url ? "به آدرس دیگری ثبت شده" : "ثبت نشده"}</span>}</dd></div>
              <div><dt className="text-xs text-slate-500">پیام‌های در صف تلگرام</dt><dd>{bot.pending}</dd></div>
              {bot.lastError && <div className="sm:col-span-3"><dt className="text-xs text-slate-500">آخرین خطای تلگرام</dt><dd className="ltr text-start text-accent">{bot.lastError}{bot.lastErrorAt && ` (${formatJalali(bot.lastErrorAt, true)})`}</dd></div>}
            </dl>
          )}
          {token && (
            <ActionForm action={registerWebhookAction}>
              <SubmitButton variant={webhookOk ? "secondary" : undefined}>{webhookOk ? "ثبت دوباره Webhook" : "ثبت Webhook ربات"}</SubmitButton>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
