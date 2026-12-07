# Milad Club

سیستم مدیریت عملیات تیم مارکتینگ **بازار میلاد**: پنل مدیریت **Milad Marketing Control Center** (Next.js روی Vercel) و ربات تلگرام **Milad Marketing Team Warm-up**.

> **وضعیت: هر ۵ فاز پیاده‌سازی شده است**
> فاز ۱: ورود امن ادمین، دو نقش، اعضا، عناوین شغلی، پلتفرم‌ها، اتصال امن تلگرام، مرکز مدیریت قابلیت‌ها، تنظیمات و تاریخچه.
> فاز ۲: تقویم محتوایی (ماهانه، هفتگی، روزانه، کانبان، زمانی، جدول، کشیدن و رها کردن، ورود CSV)، گردش کار محتوا، وظایف (تکرارشونده، وابستگی، زیرمجموعه)، پیام صبحگاهی، موتور گزارش با منطق شرطی، گزارش پایان روز و میان‌روز، پیگیری انتشار هر پلتفرم، موانع و درخواست تغییر زمان، هشدارها، زمان‌بندی پویا، صف ارسال و مرکز پیام‌ها.
> فاز ۳: توزیع هوشمند رسانه با file_id تلگرام (بدون ذخیره فایل)، تأیید محتوا با نسخه‌بندی، امتیاز کیفیت کلی و چندمعیاره با وزن، سهم مشارکت، یادآوری و ارجاع تأییدهای عقب‌افتاده مدیران.
> فاز ۴: گزارش مدیریتی هفتگی (جمعه) و ماهانه با منوهای تفکیکی در تلگرام و نسخه کامل در پنل، شاخص‌های KPI با تعریف شفاف، پروفایل عملکرد اعضا با روند، تحلیل تأخیر (قابل انتساب / خارجی)، خروجی Excel، CSV و PDF (چاپ).
> فاز ۵: مدیریت کمپین با عملکرد مستقل، مدیریت ظرفیت کاری و بازتوزیع وظایف، بانک ایده از طریق ربات (تأیید، رد، درخواست توضیح، تبدیل به وظیفه یا تقویم)، آرشیو قابل جست‌وجوی محتوا، دستیار مدیریتی هوشمند و تحلیل هوشمند گزارش هفتگی با سقف مصرف و قواعد ایمنی. همه ماژول‌های فاز ۵ پیش‌فرض خاموش‌اند.

## شروع سریع

```bash
npm install
cp .env.example .env.local     # مقادیر را پر کنید
npm run db:migrate             # ساخت جدول‌ها در Supabase
npm run admin:create -- --email you@example.com --name "نام شما"
npm run dev                    # http://localhost:3000
```

راهنمای کامل استقرار (Supabase، BotFather، Vercel، Webhook، پشتیبان‌گیری): [`docs/setup.md`](docs/setup.md)

## مستندات

- [`docs/architecture.md`](docs/architecture.md) — معماری، Feature Flagها، امنیت، محدودیت‌های Vercel و تلگرام، هزینه‌ها، برنامه فازها
- [`docs/setup.md`](docs/setup.md) — نصب، استقرار و آزمون پذیرش
- [`docs/testing.md`](docs/testing.md) — تست‌ها و وضعیت آخرین اجرا
- [`docs/feature-flags.md`](docs/feature-flags.md) — فهرست قابلیت‌ها، پیش‌فرض‌ها و وابستگی‌ها
- [`docs/api.md`](docs/api.md) — مسیرهای HTTP، Webhook، Cron و خروجی
- [`docs/security.md`](docs/security.md) — امنیت، حریم داده و قواعد هوش مصنوعی
- [`docs/deliverables.md`](docs/deliverables.md) — نگاشت خروجی‌های نهایی سند به فایل‌های پروژه

## دستورات

| دستور | کار |
|---|---|
| `npm run dev` / `build` / `start` | اجرای Next.js |
| `npm run typecheck` | بررسی TypeScript |
| `npm test` | تست‌های واحد و یکپارچه (نیازمند PostgreSQL آزمایشی) |
| `npm run test:db` | تست‌های SQL روی `$DATABASE_URL` (داخل تراکنش، بدون باقی گذاشتن داده) |
| `npm run db:migrate` | اجرای migrationها |
| `npm run admin:create` | ساخت ادمین اول یا بازنشانی رمز |
| `npm run telegram:webhook` | ثبت Webhook و دستورات ربات |

زمان‌بند: آدرس `/api/cron/tick` باید هر دقیقه فراخوانی شود. استقرار پیش‌فرض رایگان است: Supabase Free، Vercel Hobby و cron-job.org (بخش ۶ راهنمای نصب).

## فناوری‌ها

Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · PostgreSQL (Supabase) · Telegram Bot API (Webhook)

متغیرهای محیطی در [`.env.example`](.env.example) توضیح داده شده‌اند. هیچ توکن یا رازی را commit نکنید.
