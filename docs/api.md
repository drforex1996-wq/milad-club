# مسیرهای HTTP

همه مسیرها روی همان استقرار Vercel هستند. پنل مدیریت از Server Actionهای Next.js استفاده می‌کند و API عمومی برای خواندن یا نوشتن داده ندارد.

| مسیر | متد | احراز هویت | کار |
|---|---|---|---|
| `/api/telegram/webhook` | POST | هدر `X-Telegram-Bot-Api-Secret-Token` برابر `TELEGRAM_WEBHOOK_SECRET` (مقایسه زمان‌ثابت) | دریافت آپدیت‌های تلگرام. حداکثر حجم ۱ مگابایت. هر `update_id` یک بار پردازش می‌شود. جز برای درخواست غیرمجاز (401) یا بدنه نامعتبر (400/413) همیشه 200 برمی‌گرداند |
| `/api/cron/tick` | GET یا POST | `Authorization: Bearer <CRON_SECRET>` یا هدر `x-cron-secret` | یک دور زمان‌بند: برنامه‌ریزی پیام‌های سررسید، هشدارها، وظایف تکرارشونده، گزارش هفتگی و ماهانه، ارسال صف. باید هر دقیقه فراخوانی شود. بدون `CRON_SECRET` پاسخ 503 |
| `/api/health` | GET | ندارد | `{"ok":true,"db":"up"}` یا 503. هیچ تنظیمی را افشا نمی‌کند |
| `/api/export` | GET | نشست ادمین | خروجی گزارش. پارامترها: `type` (یکی از `daily`, `weekly`, `monthly`, `individual`, `platform`, `campaign`, `publication`, `delays`, `quality`, `approvals`)، `format` (`xlsx` یا `csv`)، `from` و `to` (YYYY-MM-DD)، و بسته به نوع `user`، `campaign` یا `platform`. هر خروجی در Audit Log ثبت می‌شود |
| `/print` | GET | نشست ادمین | نسخه قابل چاپ همان گزارش‌ها برای ذخیره PDF از مرورگر (همان پارامترهای `/api/export`) |

## پاسخ `/api/cron/tick`

```json
{ "paused": false, "planned": 3, "alerts": 1, "recurring": 0, "sent": 4, "skipped": 0, "failed": 0, "retried": 0, "errors": [] }
```

`paused: true` یعنی اتوماسیون از پنل متوقف شده است.

## ثبت Webhook

```bash
npm run telegram:webhook            # setWebhook با راز و فهرست دستورات ربات
npm run telegram:webhook -- --info  # وضعیت و آخرین خطای تلگرام
```

## سرویس‌های بیرونی

| سرویس | استفاده | چه چیزی ارسال می‌شود |
|---|---|---|
| Telegram Bot API | ارسال پیام، ویرایش منو، کپی رسانه با `copyMessage` | متن پیام‌ها و شناسه چت اعضا |
| Anthropic Messages API (اختیاری) | دستیار و تحلیل هوشمند | فقط داده تجمیعی و حداقلی (بخش «دستیار مدیریتی هوشمند» در `architecture.md`) |
