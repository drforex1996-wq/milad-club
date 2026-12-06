# راهنمای نصب و راه‌اندازی (فاز ۱)

ترتیب پیشنهادی: Supabase ← BotFather ← Vercel ← Migration و ادمین اول ← Webhook ← آزمون نهایی.

پیش‌نیاز روی سیستم خودتان: Node.js نسخه ۲۰.۹ یا بالاتر و Git.

```bash
git clone https://github.com/drforex1996-wq/milad-club.git
cd milad-club
npm install
cp .env.example .env.local
```

## ۱. Supabase

1. در [supabase.com](https://supabase.com) پروژه جدید بسازید (منطقه نزدیک، مثلاً Frankfurt). رمز دیتابیس را جایی امن نگه دارید.
2. در داشبورد پروژه روی **Connect** بزنید:
   - رشته اتصال **Transaction pooler** (پورت 6543) ← `DATABASE_URL`
   - رشته اتصال **Session pooler** یا Direct (پورت 5432) ← `MIGRATION_DATABASE_URL`
3. در `.env.local` قرار دهید و جدول‌ها را بسازید:

```bash
npm run db:migrate
```

اسکریپت هر فایل `supabase/migrations` را یک بار و در یک تراکنش اجرا می‌کند و تغییر فایل‌های اجراشده را رد می‌کند. (روش جایگزین: محتوای فایل‌ها را به ترتیب در SQL Editor سوپابیس اجرا کنید.)

4. (اختیاری ولی توصیه‌شده) تست‌های دیتابیس را روی یک دیتابیس **آزمایشی** اجرا کنید؛ همه چیز داخل یک تراکنش rollback می‌شود:

```bash
psql "$MIGRATION_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/tests/phase1_test.sql
```

> چون برنامه فقط از سمت سرور وصل می‌شود، از کلیدهای `anon` و `service_role` سوپابیس استفاده نمی‌شود. RLS روی همه جداول فعال و بدون Policy است، پس API عمومی سوپابیس به داده‌ها دسترسی ندارد.

## ۲. ساخت ربات در BotFather

1. در تلگرام به [@BotFather](https://t.me/BotFather) پیام دهید و `/newbot` را بفرستید.
2. نام نمایشی: `Milad Marketing Team Warm-up` — نام کاربری: چیزی مثل `MiladMarketingBot` (باید به `bot` ختم شود).
3. توکن دریافتی ← `TELEGRAM_BOT_TOKEN`. این توکن را در چت، گیت یا جای عمومی قرار ندهید.
4. نام کاربری ربات (بدون @) ← `TELEGRAM_BOT_USERNAME`.
5. پیشنهادها: `/setdescription` و `/setuserpic` برای معرفی ربات؛ `/setjoingroups` ← Disable (ربات در فاز ۱ فقط در چت خصوصی کار می‌کند).

یک راز تصادفی برای Webhook بسازید ← `TELEGRAM_WEBHOOK_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## ۳. Vercel

1. در [vercel.com](https://vercel.com) → **Add New → Project** → ریپوی `milad-club` را Import کنید. Framework به‌صورت خودکار Next.js تشخیص داده می‌شود.
2. در **Settings → Environment Variables** (برای Production و Preview):

| متغیر | مقدار |
|---|---|
| `DATABASE_URL` | رشته Transaction pooler (6543) |
| `TELEGRAM_BOT_TOKEN` | توکن BotFather |
| `TELEGRAM_BOT_USERNAME` | نام کاربری ربات بدون @ |
| `TELEGRAM_WEBHOOK_SECRET` | راز تصادفی بالا |
| `APP_URL` | آدرس نهایی، مثلاً `https://milad-club.vercel.app` |

3. Deploy کنید. سپس `https://<آدرس>/api/health` باید `{"ok":true,"db":"up"}` برگرداند.

> پلن رایگان Hobby در Vercel فقط برای استفاده شخصی و غیرتجاری است؛ برای استفاده سازمانی پلن Pro لازم است. فاز ۲ برای زمان‌بندی دقیقه‌ای هم به Pro (یا یک زمان‌بند خارجی) نیاز دارد. جزئیات در `docs/architecture.md`.

## ۴. ادمین اول

با همان `.env.local` (که `DATABASE_URL` آن به دیتابیس اصلی اشاره می‌کند):

```bash
npm run admin:create -- --email you@example.com --name "نام و نام خانوادگی"
```

رمز عبور پرسیده می‌شود و نمایش داده نمی‌شود (حداقل ۱۰ کاراکتر، شامل حرف و عدد). اجرای دوباره با همان ایمیل، رمز را بازنشانی می‌کند. ادمین‌های بعدی از داخل پنل ساخته می‌شوند.

## ۵. ثبت Webhook

```bash
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... APP_URL=https://... npm run telegram:webhook
```

خروجی باید آدرس `https://<آدرس>/api/telegram/webhook` و `pending: 0` را نشان دهد. برای دیدن وضعیت بدون تغییر: `npm run telegram:webhook -- --info`.

اگر بعداً `TELEGRAM_WEBHOOK_SECRET` یا دامنه را تغییر دادید، این مرحله را دوباره اجرا کنید.

## ۶. آزمون پذیرش فاز ۱

1. `https://<آدرس>/login` ← ورود با ادمین اول.
2. **عناوین شغلی** ← مثلاً `Social Media Manager` و `Graphic Designer` را اضافه کنید.
3. **اعضای تیم ← عضو جدید** ← یک عضو با عنوان شغلی بسازید.
4. در صفحه عضو ← **ساخت لینک دعوت** ← لینک را با گوشی خود عضو باز کنید ← پیام «حساب شما با موفقیت متصل شد» و منوی «پروفایل من / راهنما».
5. همان لینک را از حساب تلگرام دیگری باز کنید ← باید رد شود.
6. خودتان را هم با لینک دعوت به ربات وصل کنید ← دکمه «پنل مدیریت» در منوی ادمین.
7. **مرکز مدیریت قابلیت‌ها** ← «تقویم محتوایی» را خاموش کنید ← «پیگیری انتشار» به «منتظر پیش‌نیاز» تغییر می‌کند ← دوباره روشن کنید.
8. عضو را **غیرفعال** کنید ← دکمه‌های ربات برای او کار نمی‌کند ← دوباره فعال کنید.
9. **تاریخچه فعالیت‌ها** ← همه کارهای بالا با مقدار قبلی و جدید ثبت شده‌اند.

## پشتیبان‌گیری و بازیابی

- پلن Pro سوپابیس پشتیبان روزانه خودکار دارد. در پلن رایگان، به‌صورت دوره‌ای خروجی بگیرید:

```bash
pg_dump "$MIGRATION_DATABASE_URL" --no-owner --format=custom -f milad-club-$(date +%F).dump
```

- بازیابی روی یک پروژه خالی:

```bash
pg_restore --no-owner --dbname "$MIGRATION_DATABASE_URL" milad-club-YYYY-MM-DD.dump
```

- فایل‌های پشتیبان شامل اطلاعات شخصی اعضا هستند؛ آن‌ها را رمزگذاری‌شده و دور از دسترس عمومی نگه دارید.

## عیب‌یابی

| نشانه | بررسی |
|---|---|
| ربات پاسخ نمی‌دهد | `npm run telegram:webhook -- --info` ← `Last error`. اگر 401 است، راز Webhook در Vercel و اسکریپت یکسان نیست |
| «تنظیم نشده» در داشبورد | متغیرهای `APP_URL` یا `TELEGRAM_BOT_USERNAME` را تنظیم و دوباره Deploy کنید |
| خطای اتصال دیتابیس | `DATABASE_URL` باید رشته Transaction pooler (6543) باشد |
| خطای ربات در داشبورد | جدول `telegram_updates` ستون `error` |
