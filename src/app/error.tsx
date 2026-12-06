"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-bold">خطایی رخ داد</h1>
      <p className="text-sm text-slate-500">اگر مشکل ادامه داشت، اتصال پایگاه داده و متغیرهای محیطی را بررسی کنید.</p>
      <button onClick={reset} className="rounded-lg bg-brand px-4 py-2 text-sm text-white">تلاش دوباره</button>
    </main>
  );
}
