import { formatJalali, formatTimeOfDay, weekdayLabels } from "../time";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface MemberProfile {
  fullName: string;
  role: "ADMIN" | "TEAM_MEMBER";
  jobTitle: string | null;
  managerName: string | null;
  workDays: number[];
  workStart: string;
  workEnd: string;
  warmupTime: string;
  checkoutTime: string;
  platforms: string[];
  joinedAt: string | Date;
}

export const T = {
  notRegistered:
    "سلام 👋\nاین ربات مخصوص اعضای تیم مارکتینگ بازار میلاد است.\n\nبرای اتصال حساب، لینک دعوت را از ادمین تیم دریافت کنید و روی آن بزنید.",
  inactive: "حساب شما در حال حاضر غیرفعال است. برای پیگیری با ادمین تیم تماس بگیرید.",
  noAccess: "دسترسی به این بخش برای شما فعال نیست.",
  featureOff: "این بخش در حال حاضر فعال نیست.",
  error: "خطایی رخ داد. لطفاً چند لحظه بعد دوباره تلاش کنید.",
  invite: {
    invalid: "این لینک دعوت معتبر نیست. لطفاً لینک جدید را از ادمین تیم بگیرید.",
    expired: "مهلت این لینک دعوت تمام شده است. لطفاً لینک جدید را از ادمین تیم بگیرید.",
    revoked: "این لینک دعوت باطل شده است. لطفاً لینک جدید را از ادمین تیم بگیرید.",
    used: "این لینک دعوت قبلاً استفاده شده است. اگر حساب شما نیست، به ادمین تیم اطلاع دهید.",
    user_inactive: "حساب سازمانی مربوط به این دعوت غیرفعال است. با ادمین تیم تماس بگیرید.",
    telegram_linked_elsewhere: "این حساب تلگرام قبلاً به پروفایل دیگری متصل شده است. با ادمین تیم تماس بگیرید.",
    user_linked_elsewhere: "این پروفایل قبلاً به حساب تلگرام دیگری متصل شده است. با ادمین تیم تماس بگیرید.",
  } as Record<string, string>,
};

export function welcomeText(name: string, firstTime: boolean): string {
  const greeting = firstTime
    ? `✅ حساب شما با موفقیت متصل شد.\n\nخوش آمدی، <b>${escapeHtml(name)}</b>!`
    : `سلام <b>${escapeHtml(name)}</b> 👋`;
  return `${greeting}\n\nاز منوی زیر بخش موردنظر را انتخاب کن.`;
}

export function menuText(name: string): string {
  return `🏠 <b>منوی اصلی</b>\n${escapeHtml(name)}، بخش موردنظر را انتخاب کن.`;
}

export function profileText(p: MemberProfile): string {
  const lines = [
    "👤 <b>پروفایل من</b>",
    "",
    `نام: ${escapeHtml(p.fullName)}`,
    `نقش: ${p.role === "ADMIN" ? "ادمین" : "عضو تیم"}`,
    `عنوان شغلی: ${p.jobTitle ? escapeHtml(p.jobTitle) : "—"}`,
    `مدیر مستقیم: ${p.managerName ? escapeHtml(p.managerName) : "—"}`,
    `روزهای کاری: ${p.workDays.length ? weekdayLabels(p.workDays) : "—"}`,
    `ساعت کاری: ${formatTimeOfDay(p.workStart)} تا ${formatTimeOfDay(p.workEnd)}`,
    `پیام صبحگاهی: ${formatTimeOfDay(p.warmupTime)}`,
    `گزارش پایان روز: ${formatTimeOfDay(p.checkoutTime)}`,
    `پلتفرم‌ها: ${p.platforms.length ? p.platforms.map(escapeHtml).join("، ") : "—"}`,
    `تاریخ عضویت: ${formatJalali(p.joinedAt)}`,
    "",
    "برای تغییر این اطلاعات با ادمین تیم هماهنگ کن.",
  ];
  return lines.join("\n");
}

export function helpText(isAdmin: boolean): string {
  const base = [
    "❓ <b>راهنما</b>",
    "",
    "• همه کارها با دکمه‌ها انجام می‌شود و نیازی به تایپ دستور نیست.",
    "• هر وقت لازم شد، /start را بفرست تا منوی اصلی نمایش داده شود.",
    "• بخش‌هایی که ادمین فعال کند، به‌مرور در منو اضافه می‌شوند.",
  ];
  if (isAdmin) base.push("• تنظیمات، اعضا و قابلیت‌ها از «⚙️ پنل مدیریت» در دسترس است.");
  return base.join("\n");
}
