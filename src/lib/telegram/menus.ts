import { CURRENT_PHASE, type FeatureKey } from "../features/registry";
import type { InlineButton, InlineKeyboard } from "./types";

export type Role = "ADMIN" | "TEAM_MEMBER";

/**
 * A menu entry is shown only when its feature is effective for the user
 * AND its handler exists in the deployed phase. This keeps the rule
 * "no button without a working function".
 */
export interface MenuItem {
  action: string;          // callback_data, e.g. "profile"
  label: string;
  feature: FeatureKey;
  phase: number;           // phase that implements this button's handler
  url?: "panel";           // render as a URL button to the admin panel
}

export const MEMBER_MENU: readonly MenuItem[] = [
  { action: "today", label: "📅 برنامه امروز", feature: "content_calendar", phase: 2 },
  { action: "tomorrow", label: "📆 برنامه فردا", feature: "content_calendar", phase: 2 },
  { action: "after", label: "🗓 برنامه پس‌فردا", feature: "content_calendar", phase: 2 },
  { action: "tasks", label: "🎯 وظایف من", feature: "task_management", phase: 2 },
  { action: "report", label: "📊 ثبت گزارش", feature: "interactive_reporting", phase: 2 },
  { action: "media", label: "📤 ارسال محتوا", feature: "smart_media_distribution", phase: 3 },
  { action: "pub", label: "📢 ثبت انتشار", feature: "publication_tracking", phase: 2 },
  { action: "blocker", label: "⚠️ اعلام مشکل", feature: "task_management", phase: 2 },
  { action: "idea", label: "💡 ثبت ایده", feature: "idea_bank", phase: 5 },
  { action: "profile", label: "👤 پروفایل من", feature: "team_management", phase: 1 },
  { action: "help", label: "❓ راهنما", feature: "authentication", phase: 1 },
];

export const ADMIN_MENU: readonly MenuItem[] = [
  { action: "a_today", label: "📊 وضعیت امروز", feature: "task_management", phase: 2 },
  { action: "a_team", label: "👥 عملکرد تیم", feature: "weekly_report", phase: 4 },
  { action: "a_calendar", label: "📅 تقویم محتوایی", feature: "content_calendar", phase: 2 },
  { action: "a_approval", label: "✅ تأیید محتوا", feature: "content_approval", phase: 3 },
  { action: "a_followup", label: "⚠️ موارد نیازمند پیگیری", feature: "delay_alerts", phase: 2 },
  { action: "a_weekly", label: "📈 گزارش هفتگی", feature: "weekly_report", phase: 4 },
  { action: "pub", label: "📢 ثبت انتشار", feature: "publication_tracking", phase: 2 },
  { action: "a_broadcast", label: "📢 ارسال پیام", feature: "team_management", phase: 2 },
  { action: "a_ai", label: "🤖 دستیار مدیریتی", feature: "ai_assistant", phase: 5 },
  { action: "panel", label: "⚙️ پنل مدیریت", feature: "feature_control", phase: 1, url: "panel" },
  { action: "profile", label: "👤 پروفایل من", feature: "team_management", phase: 1 },
  { action: "help", label: "❓ راهنما", feature: "authentication", phase: 1 },
];

export function visibleItems(role: Role, enabled: ReadonlySet<string>, phase = CURRENT_PHASE): MenuItem[] {
  const items = role === "ADMIN" ? ADMIN_MENU : MEMBER_MENU;
  return items.filter((i) => i.phase <= phase && enabled.has(i.feature));
}

/** Is this callback action allowed for this user right now? */
export function isActionAllowed(action: string, role: Role, enabled: ReadonlySet<string>, phase = CURRENT_PHASE): boolean {
  return visibleItems(role, enabled, phase).some((i) => i.action === action && !i.url);
}

function rows(buttons: InlineButton[], perRow = 2): InlineButton[][] {
  const out: InlineButton[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) out.push(buttons.slice(i, i + perRow));
  return out;
}

export function mainMenuKeyboard(role: Role, enabled: ReadonlySet<string>, panelUrl: string | null, phase = CURRENT_PHASE): InlineKeyboard {
  const buttons: InlineButton[] = [];
  for (const item of visibleItems(role, enabled, phase)) {
    if (item.url === "panel") {
      if (panelUrl) buttons.push({ text: item.label, url: panelUrl });
    } else {
      buttons.push({ text: item.label, callback_data: item.action });
    }
  }
  return { inline_keyboard: rows(buttons) };
}

/** Mini App path of the social media calendar. */
export const MINI_CALENDAR_PATH = "/m";

/**
 * Main menu plus, for calendar editors, a first row that opens the
 * social media calendar Mini App. Telegram requires an https URL.
 */
export function menuWithCalendar(keyboard: InlineKeyboard, opts: { canEdit: boolean; appUrl: string | null; enabled: ReadonlySet<string> }): InlineKeyboard {
  if (!opts.canEdit || !opts.enabled.has("content_calendar") || !opts.appUrl?.startsWith("https://")) return keyboard;
  return { inline_keyboard: [[{ text: "🗓 تقویم سوشال مدیا", web_app: { url: `${opts.appUrl.replace(/\/+$/, "")}${MINI_CALENDAR_PATH}` } }], ...keyboard.inline_keyboard] };
}

export function backKeyboard(): InlineKeyboard {
  return { inline_keyboard: [[{ text: "🏠 منوی اصلی", callback_data: "menu" }]] };
}
