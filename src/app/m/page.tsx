import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { CalendarApp } from "./calendar-app";

export const metadata: Metadata = { title: "تقویم سوشال مدیا | Milad Club" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover" };

/** Telegram Mini App: the social media calendar, opened from the bot. */
export default function MiniCalendarPage() {
  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      <CalendarApp />
    </>
  );
}
