import type { Metadata } from "next";
import { Vazirmatn } from "next/font/google";
import type { CSSProperties, ReactNode } from "react";
import { getDb } from "@/lib/db";
import { DEFAULT_SETTINGS, getSettings, type Settings } from "@/lib/repo/settings";
import "./globals.css";

const vazirmatn = Vazirmatn({ subsets: ["arabic", "latin"], variable: "--font-vazirmatn", display: "swap" });

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Milad Marketing Control Center",
  robots: { index: false, follow: false },
};

async function loadSettings(): Promise<Settings> {
  try {
    return await getSettings(getDb());
  } catch {
    // Before the database is configured, the login page still renders.
    return DEFAULT_SETTINGS;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const s = await loadSettings();
  const style = {
    "--brand-primary": s.brand_colors.primary,
    "--brand-secondary": s.brand_colors.secondary,
    "--brand-dark": s.brand_colors.dark,
    "--brand-accent": s.brand_colors.accent,
  } as CSSProperties;
  return (
    <html lang="fa" dir="rtl" className={vazirmatn.variable} style={style}>
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
