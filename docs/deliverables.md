# خروجی‌های نهایی (بخش ۴۳ سند)

| خروجی | محل |
|---|---|
| Complete Source Code | همین مخزن (`src/`) |
| Production-ready Admin Panel | `src/app/(panel)/` — پیش از استفاده `npm run build` اجرا شود |
| Operational Telegram Bot | `src/lib/telegram/`، `src/lib/phase3`–`phase5`، مسیر `/api/telegram/webhook` |
| Database Schema و Migrations | `supabase/migrations/` (۶ فایل، به ترتیب اجرا شوند) |
| API Documentation | [`docs/api.md`](api.md) |
| Architecture Documentation | [`docs/architecture.md`](architecture.md) |
| Feature Flag Documentation | [`docs/feature-flags.md`](feature-flags.md) |
| Scheduler Configuration | `docs/setup.md` بخش ۶ و «محدودیت‌های Vercel» در `architecture.md` |
| Environment Variables Template | [`.env.example`](../.env.example) |
| README | [`README.md`](../README.md) |
| Installation Guide | [`docs/setup.md`](setup.md) |
| BotFather Setup Guide | `docs/setup.md` بخش ۲ |
| Telegram Webhook Guide | `docs/setup.md` بخش ۵ و `docs/api.md` |
| Vercel Deployment Guide | `docs/setup.md` بخش ۳ |
| Security Documentation | [`docs/security.md`](security.md) |
| Backup & Recovery Guide | `docs/setup.md` بخش «پشتیبان‌گیری و بازیابی» |
| Testing Documentation | [`docs/testing.md`](testing.md) |
| Cost Estimation | `docs/architecture.md` بخش «برآورد هزینه» |
| Initial Admin Setup | `docs/setup.md` بخش ۴ (`npm run admin:create`) |
| Optional Demo Data | `supabase/demo/demo_data.sql` و `demo_cleanup.sql` — فقط برای پروژه آزمایشی؛ همه رکوردها با پیشوند «[دمو]»، بدون اتصال تلگرام و بدون امکان ورود |

## آزمون‌های پذیرش (بخش ۴۲ سند)

«خودکار» یعنی سناریو در تست‌های یکپارچه با دیتابیس واقعی و تلگرام شبیه‌سازی‌شده اجرا می‌شود. «دستی» یعنی پس از استقرار طبق `docs/setup.md` بررسی شود.

| # | سناریو | پوشش |
|---|---|---|
| ۱ | ورود ادمین به پنل | خودکار (منطق ورود و نشست) + دستی (صفحه) |
| ۲ | تعریف عضو جدید | خودکار + دستی |
| ۳ | اتصال حساب تلگرام عضو | خودکار |
| ۴ | عنوان شغلی مستقل از نقش | خودکار |
| ۵ | ایجاد یا ورود تقویم محتوایی | خودکار (ایجاد و ورود CSV) |
| ۶ | اختصاص وظایف | خودکار |
| ۷ | پیام صبحگاهی در زمان مقرر | خودکار (ساعت شبیه‌سازی‌شده) |
| ۸ | برنامه امروز، فردا، پس‌فردا | خودکار |
| ۹ | ثبت وضعیت انتشار هر پلتفرم با دکمه | خودکار |
| ۱۰ | گزارش پایان روز بدون تایپ طولانی | خودکار |
| ۱۱ | ارسال فایل در ربات توسط گرافیست | خودکار |
| ۱۲ | ارسال بدون ذخیره رسانه روی Vercel | خودکار (`copyMessage` با `file_id`؛ هیچ ستون باینری) |
| ۱۳–۱۵ | تأیید یا رد، درخواست اصلاح، بررسی نسخه اصلاح‌شده | خودکار |
| ۱۶ | امتیاز محتوا | خودکار |
| ۱۷ | یادآوری تأیید عقب‌افتاده | خودکار |
| ۱۸–۲۰ | گزارش جمعه از داده واقعی، آمار مستقل هر پلتفرم، گزارش کامل در پنل | خودکار (داده) + دستی (صفحه پنل) |
| ۲۱–۲۲ | خاموش کردن تأیید محتوا و ادامه گردش کار | خودکار |
| ۲۳ | توقف پیام‌ها و Jobهای قابلیت غیرفعال | خودکار |
| ۲۴ | حفظ اطلاعات پس از غیرفعال‌سازی | خودکار |
| ۲۵ | فعال‌سازی دوباره | خودکار |
| ۲۶ | تغییر زمان‌بندی بدون تغییر کد | خودکار |
| ۲۷ | کنترل ارسال تکراری | خودکار (`dedupe_key` و `update_id`) |
| ۲۸ | مسدود شدن دسترسی غیرمجاز | خودکار |
| ۲۹ | ثبت تاریخچه تغییرات | خودکار |
| ۳۰ | استقرار روی Vercel | **دستی**: `npm run build` و Deploy (در محیط توسعه این پروژه نصب بسته‌ها ممکن نبود؛ بخش «آنچه هنوز پوشش داده نشده» در `docs/testing.md`) |
