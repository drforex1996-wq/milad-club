# Milad Club

سیستم مدیریت عملیات تیم مارکتینگ **بازار میلاد**: پنل مدیریت **Milad Marketing Control Center** (Next.js روی Vercel) و ربات تلگرام **Milad Marketing Team Warm-up**.

> **وضعیت: فاز ۱ از ۵ (هسته سیستم)**
> شامل: ورود امن ادمین، دو نقش (ادمین / عضو تیم)، مدیریت اعضا، عناوین شغلی، پلتفرم‌ها، اتصال امن تلگرام با لینک دعوت، منوی ربات، مرکز مدیریت قابلیت‌ها، تنظیمات برند و تاریخچه تغییرات.
> تقویم محتوایی، وظایف، پیام صبحگاهی و گزارش‌ها از فاز ۲ اضافه می‌شوند.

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

## فناوری‌ها

Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · PostgreSQL (Supabase) · Telegram Bot API (Webhook)

متغیرهای محیطی در [`.env.example`](.env.example) توضیح داده شده‌اند. هیچ توکن یا رازی را commit نکنید.
