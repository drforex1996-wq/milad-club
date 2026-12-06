# تست‌ها

| لایه | فایل | اجرا |
|---|---|---|
| دیتابیس (Constraint، Feature Flag، دعوت‌نامه، Idempotency، Audit، RLS) | `supabase/tests/phase1_test.sql` | `npm run test:db` |
| منطق خالص (رمزنگاری، اعتبارسنجی، منوها، کلاینت تلگرام، هم‌خوانی registry با migration) | `tests/unit/` | `npm run test:unit` |
| یکپارچه (ورود، اعضا، ربات کامل با تلگرام شبیه‌سازی‌شده، قابلیت‌ها، تنظیمات) | `tests/integration/` | `npm run test:integration` |

تست‌های یکپارچه روی یک PostgreSQL واقعی اجرا می‌شوند و برای هر اجرا دیتابیس تازه‌ای با همه migrationها می‌سازند. اتصال با `psql`:

```bash
TEST_PGHOST=localhost TEST_PGPORT=5432 TEST_PGUSER=postgres npm run test:integration
```

(اگر PostgreSQL در دسترس نباشد، این تست‌ها Skip می‌شوند.) هرگز این تست‌ها را روی دیتابیس اصلی اجرا نکنید.

## وضعیت آخرین اجرا (۱۵ آذر ۱۴۰۵)

| مجموعه | نتیجه |
|---|---|
| دیتابیس | ۴۵ از ۴۵ |
| واحد | ۱۴ از ۱۴ |
| یکپارچه | ۲۴ از ۲۴ |

یک بررسی جهش (Mutation) هم انجام شد: با حذف بررسی مجوز Callback در ربات، تست «forged or not-yet-built actions are refused» شکست خورد؛ یعنی تست‌ها واقعاً رفتار امنیتی را می‌سنجند.

## آنچه هنوز با تست خودکار پوشش داده نشده

- صفحات پنل (React) و Server Actionها: نیازمند `npm run build` و یک آزمون دستی طبق بخش ۶ `docs/setup.md`.
- درایور `postgres` در محیط واقعی (`src/lib/db.ts`): تست‌های یکپارچه همان کوئری‌ها را از طریق `psql` اجرا می‌کنند.
- تماس واقعی با Telegram Bot API: در تست‌ها شبیه‌سازی شده است.
