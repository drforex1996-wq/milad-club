/**
 * Default message templates. Admins can override any key from the panel
 * (notification_templates). Placeholders: {name}, {date}, … Unknown
 * placeholders are left as they are so mistakes are visible.
 */
export const DEFAULT_TEMPLATES = {
  "warmup.greeting": "☀️ صبح بخیر، {name}\n\nبه برنامه روزانه تیم مارکتینگ میلاد خوش آمدی.",
  "warmup.reminder": "⏰ {name}، هنوز برنامه امروز را تأیید نکرده‌ای. لطفاً نگاهی بینداز.",
  "checkout.intro": "📋 <b>گزارش پایان روز</b>\n{name}، ثبت گزارش کمتر از یک دقیقه طول می‌کشد.",
  "midday.intro": "🕛 <b>بررسی میان‌روز</b>\n{name}، کارها چطور پیش می‌رود؟",
  "report.reminder": "⏰ {name}، گزارش «{title}» هنوز ثبت نشده است.",
  "report.custom_intro": "📝 <b>{title}</b>\n{description}",
  "alert.deadline_soon": "⏳ ددلاین وظیفه «{task}» نزدیک است: {deadline}",
  "alert.task_overdue": "⚠️ وظیفه «{task}» ({assignee}) از ددلاین {deadline} عقب افتاده است.",
  "alert.content_tomorrow_not_ready": "⚠️ محتوای فردا «{content}» هنوز در مرحله «{stage}» است.",
  "alert.publication_unreported": "📢 وضعیت انتشار «{content}» در {platform} هنوز ثبت نشده است.",
  "alert.report_missing": "📋 این افراد هنوز گزارش «{title}» امروز را ثبت نکرده‌اند:\n{people}",
  "alert.blocker_reported": "🚧 <b>مانع اجرایی</b>\n{name}: {category}\n{detail}",
  "alert.schedule_changed": "🔄 برنامه محتوای «{content}» تغییر کرد: {change}",
  "alert.delivery_failure": "⚠️ ارسال {count} پیام در یک ساعت گذشته ناموفق بود. مرکز پیام‌ها را بررسی کنید.",
  "alert.dependency_pending": "🔗 وظیفه «{task}» منتظر تکمیل «{dependency}» است.",
  "workflow.next_stage": "➡️ محتوای «{content}» به مرحله «{stage}» رسید و نوبت شماست.{deadline}",
  "task.assigned": "🎯 وظیفه جدید: «{task}»{deadline}",
  "admin.daily": "📊 <b>گزارش روزانه {date}</b>",
} as const;

export type TemplateKey = keyof typeof DEFAULT_TEMPLATES;

export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  "warmup.greeting": "پیام صبحگاهی — سلام",
  "warmup.reminder": "یادآوری تأیید برنامه صبح",
  "checkout.intro": "گزارش پایان روز — مقدمه",
  "midday.intro": "بررسی میان‌روز — مقدمه",
  "report.reminder": "یادآوری گزارش ثبت‌نشده",
  "report.custom_intro": "فرم گزارش اختصاصی — مقدمه",
  "alert.deadline_soon": "هشدار نزدیک شدن ددلاین",
  "alert.task_overdue": "هشدار وظیفه عقب‌افتاده",
  "alert.content_tomorrow_not_ready": "هشدار آماده نبودن محتوای فردا",
  "alert.publication_unreported": "هشدار گزارش‌نشدن انتشار",
  "alert.report_missing": "هشدار گزارش‌های ثبت‌نشده (برای ادمین)",
  "alert.blocker_reported": "اعلام مانع اجرایی",
  "alert.schedule_changed": "تغییر برنامه محتوا",
  "alert.delivery_failure": "اختلال در ارسال پیام",
  "alert.dependency_pending": "وابستگی تکمیل‌نشده",
  "workflow.next_stage": "اطلاع به مسئول مرحله بعد",
  "task.assigned": "اطلاع وظیفه جدید",
  "admin.daily": "گزارش روزانه ادمین — عنوان",
};

export function isTemplateKey(k: string): k is TemplateKey {
  return k in DEFAULT_TEMPLATES;
}

/** Placeholder values are HTML-escaped; template text may contain <b>, <i>. */
export function render(body: string, vars: Record<string, string | number | null | undefined>): string {
  return body.replace(/\{([a-z_]+)\}/g, (m, k: string) => {
    if (!(k in vars)) return m;
    const v = vars[k];
    return v === null || v === undefined ? "" : String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  });
}

/** Only Telegram-safe tags may remain in admin-edited templates. */
export function sanitizeTemplate(body: string): string {
  return body.replace(/<(?!\/?(b|i|u|s|code)>)[^>]*>/gi, "");
}
