"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { jalaliToGregorian } from "@/lib/calendar/csv";
import { JALALI_MONTHS, toJalali } from "@/lib/jalali";

// ---------------------------------------------------------------- types
interface Platform { id: string; name: string }
interface Item {
  id: string; title: string; date: string; time: string | null; typeId: string | null; type: string | null;
  topic: string | null; caption: string | null; notes: string | null; stage: string;
  status: "active" | "done" | "cancelled"; publisher: string | null;
  platforms: { id: string; name: string; status: string | null }[];
}
interface Week {
  me: { name: string; isAdmin: boolean };
  start: string; end: string; today: string;
  items: Item[]; platforms: Platform[]; types: Platform[];
}
interface Draft {
  id: string | null; title: string; date: string; time: string; typeId: string;
  platformIds: string[]; caption: string; notes: string;
}

interface TelegramWebApp {
  initData: string;
  colorScheme?: "light" | "dark";
  ready(): void;
  expand(): void;
  showConfirm?(message: string, cb: (ok: boolean) => void): void;
  HapticFeedback?: { notificationOccurred(t: "success" | "error" | "warning"): void };
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
}
declare global { interface Window { Telegram?: { WebApp?: TelegramWebApp } } }

// ---------------------------------------------------------------- helpers
const fa = (v: string | number) => String(v).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
const DAYS = ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"];
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayLabel = (iso: string) => {
  const { jm, jd } = toJalali(iso);
  return `${fa(jd)} ${JALALI_MONTHS[jm - 1]}`;
};
const PUB: Record<string, { icon: string; cls: string; label: string }> = {
  published: { icon: "✅", cls: "bg-emerald-100 text-emerald-800", label: "منتشر شد" },
  published_late: { icon: "🕓", cls: "bg-emerald-100 text-emerald-800", label: "با تأخیر منتشر شد" },
  not_published: { icon: "❌", cls: "bg-red-100 text-red-800", label: "منتشر نشد" },
  rescheduled: { icon: "↪️", cls: "bg-amber-100 text-amber-800", label: "جابه‌جا شد" },
  not_planned: { icon: "➖", cls: "bg-slate-100 text-slate-600", label: "برنامه نداشت" },
};
const pubOf = (s: string | null) => (s ? PUB[s] : null) ?? { icon: "⏳", cls: "bg-slate-100 text-slate-600", label: "گزارش نشده" };

function tg(): TelegramWebApp | undefined {
  return typeof window === "undefined" ? undefined : window.Telegram?.WebApp;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-telegram-init-data": tg()?.initData ?? "", ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "خطایی رخ داد.");
  return body as T;
}

// ---------------------------------------------------------------- app
export function CalendarApp() {
  const [ready, setReady] = useState(false);
  const [week, setWeek] = useState<Week | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Wait for telegram-web-app.js.
  useEffect(() => {
    let tries = 0;
    const t = setInterval(() => {
      const w = tg();
      if (w || ++tries > 30) {
        clearInterval(t);
        w?.ready();
        w?.expand();
        setReady(true);
      }
    }, 100);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async (date: string | null) => {
    setLoading(true);
    try {
      const w = await api<Week>(`/api/mini/calendar${date ? `?date=${date}` : ""}`);
      setWeek(w);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (!tg()?.initData) { setError("این برنامه را از داخل ربات تلگرام و دکمه «🗓 تقویم سوشال مدیا» باز کنید."); return; }
    void load(anchor);
  }, [ready, anchor, load]);

  // Telegram back button closes the form.
  useEffect(() => {
    const b = tg()?.BackButton;
    if (!b) return;
    const close = () => setDraft(null);
    if (draft) { b.show(); b.onClick(close); } else b.hide();
    return () => b.offClick(close);
  }, [draft]);

  const flash = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 2200); };

  const days = useMemo(() => (week ? Array.from({ length: 7 }, (_, i) => addDays(week.start, i)) : []), [week]);
  const summary = useMemo(() => {
    const items = week?.items.filter((i) => i.status !== "cancelled") ?? [];
    const slots = items.flatMap((i) => i.platforms);
    return {
      items: items.length,
      published: slots.filter((s) => s.status === "published" || s.status === "published_late").length,
      slots: slots.length,
    };
  }, [week]);

  const openNew = (date: string) => setDraft({ id: null, title: "", date, time: "", typeId: "", platformIds: [], caption: "", notes: "" });
  const openEdit = (i: Item) => setDraft({
    id: i.id, title: i.title, date: i.date, time: i.time ?? "", typeId: i.typeId ?? "",
    platformIds: i.platforms.map((p) => p.id), caption: i.caption ?? "", notes: i.notes ?? "",
  });

  const saved = async (msg: string, date?: string) => {
    tg()?.HapticFeedback?.notificationOccurred("success");
    setDraft(null);
    flash(msg);
    await load(date ?? anchor);
  };

  if (error && !week) {
    return <Shell><div className="m-4 rounded-xl bg-white p-6 text-center text-sm leading-7 text-slate-700 shadow">{error}</div></Shell>;
  }
  if (!week) return <Shell><div className="p-10 text-center text-sm text-slate-500">در حال بارگذاری…</div></Shell>;

  const s = toJalali(week.start);
  const e = toJalali(week.end);
  const range = s.jm === e.jm ? `${fa(s.jd)} تا ${fa(e.jd)} ${JALALI_MONTHS[s.jm - 1]}` : `${dayLabel(week.start)} تا ${dayLabel(week.end)}`;
  const isThisWeek = week.today >= week.start && week.today <= week.end;

  return (
    <Shell>
      <header className="sticky top-0 z-10 bg-dark px-4 pb-3 pt-4 text-white shadow">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-bold">🗓 تقویم سوشال مدیا</h1>
          <span className="text-xs text-white/70">{week.me.name}</span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <button onClick={() => setAnchor(addDays(week.start, -7))} className="rounded-lg bg-white/10 px-3 py-2 text-sm" aria-label="هفته قبل">→ قبل</button>
          <div className="text-center">
            <div className="text-sm font-medium">{range}</div>
            {!isThisWeek && <button onClick={() => setAnchor(null)} className="text-xs text-secondary underline">برگشت به این هفته</button>}
            {isThisWeek && <div className="text-xs text-white/60">این هفته</div>}
          </div>
          <button onClick={() => setAnchor(addDays(week.start, 7))} className="rounded-lg bg-white/10 px-3 py-2 text-sm" aria-label="هفته بعد">بعد ←</button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
          <Stat label="محتوا" value={summary.items} />
          <Stat label="انتشار برنامه‌ریزی‌شده" value={summary.slots} />
          <Stat label="منتشرشده" value={summary.published} />
        </div>
      </header>

      <main className={`space-y-3 p-3 pb-24 transition-opacity ${loading ? "opacity-60" : ""}`}>
        {days.map((d, idx) => {
          const items = week.items.filter((i) => i.date === d);
          const isToday = d === week.today;
          return (
            <section key={d} className={`rounded-2xl bg-white p-3 shadow-sm ${isToday ? "ring-2 ring-brand" : ""}`}>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-800">
                  {DAYS[idx]} <span className="font-normal text-slate-500">{dayLabel(d)}</span>
                  {isToday && <span className="ms-2 rounded-full bg-brand px-2 py-0.5 text-[10px] text-white">امروز</span>}
                </h2>
                <button onClick={() => openNew(d)} className="rounded-lg bg-brand/10 px-3 py-1.5 text-xs font-medium text-brand">+ افزودن</button>
              </div>
              {items.length === 0 ? (
                <p className="py-1 text-xs text-slate-400">برنامه‌ای ثبت نشده</p>
              ) : (
                <ul className="space-y-2">
                  {items.map((i) => (
                    <li key={i.id}>
                      <button onClick={() => openEdit(i)} className={`w-full rounded-xl border border-slate-100 p-3 text-start active:bg-slate-50 ${i.status === "cancelled" ? "opacity-50" : ""}`}>
                        <div className="flex items-start justify-between gap-2">
                          <span className={`text-sm font-medium text-slate-900 ${i.status === "cancelled" ? "line-through" : ""}`}>{i.title}</span>
                          {i.time && <span className="shrink-0 text-xs text-slate-500">{fa(i.time)}</span>}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">{[i.type, i.stage, i.status === "cancelled" ? "لغوشده" : null].filter(Boolean).join(" · ")}</div>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {i.platforms.map((p) => {
                            const st = pubOf(p.status);
                            return <span key={p.id} className={`rounded-full px-2 py-0.5 text-[11px] ${st.cls}`}>{st.icon} {p.name}</span>;
                          })}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        <p className="px-2 text-center text-[11px] leading-5 text-slate-400">
          هر تغییری همین حالا در تقویم پنل مدیریت ثبت می‌شود. روز انتشار، ربات وضعیت انتشار هر پلتفرم را از شما می‌پرسد.
        </p>
      </main>

      {draft && (
        <ItemForm
          draft={draft}
          week={week}
          item={draft.id ? week.items.find((i) => i.id === draft.id) ?? null : null}
          onClose={() => setDraft(null)}
          onSaved={saved}
          onError={(m) => { tg()?.HapticFeedback?.notificationOccurred("error"); flash(m); }}
        />
      )}
      {toast && <div className="fixed inset-x-4 bottom-6 z-30 rounded-xl bg-slate-900/90 px-4 py-3 text-center text-sm text-white">{toast}</div>}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto min-h-screen max-w-lg bg-slate-100">{children}</div>;
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg bg-white/10 py-1.5"><div className="text-base font-bold">{fa(value)}</div><div className="text-white/70">{label}</div></div>;
}

// ---------------------------------------------------------------- form
function JalaliDate({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const j = toJalali(value);
  const set = (jy: number, jm: number, jd: number) => {
    const max = jm <= 6 ? 31 : jm <= 11 ? 30 : 30;
    let iso = jalaliToGregorian(jy, jm, Math.min(jd, max));
    // Esfand has 29 days outside leap years: fall back a day if the date rolled over.
    if (toJalali(iso).jm !== jm) iso = jalaliToGregorian(jy, jm, Math.min(jd, max) - 1);
    onChange(iso);
  };
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm";
  return (
    <div className="flex gap-2">
      <select className={`${sel} flex-1`} value={j.jd} onChange={(e) => set(j.jy, j.jm, Number(e.target.value))} aria-label="روز">
        {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{fa(d)}</option>)}
      </select>
      <select className={`${sel} flex-[2]`} value={j.jm} onChange={(e) => set(j.jy, Number(e.target.value), j.jd)} aria-label="ماه">
        {JALALI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
      </select>
      <select className={`${sel} flex-1`} value={j.jy} onChange={(e) => set(Number(e.target.value), j.jm, j.jd)} aria-label="سال">
        {[j.jy - 1, j.jy, j.jy + 1].map((y) => <option key={y} value={y}>{fa(y)}</option>)}
      </select>
    </div>
  );
}

function ItemForm({ draft, week, item, onClose, onSaved, onError }: {
  draft: Draft; week: Week; item: Item | null;
  onClose: () => void; onSaved: (msg: string, date?: string) => Promise<void>; onError: (msg: string) => void;
}) {
  const [d, setD] = useState<Draft>(draft);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const togglePlatform = (id: string) => set("platformIds", d.platformIds.includes(id) ? d.platformIds.filter((p) => p !== id) : [...d.platformIds, id]);

  const submit = async () => {
    setBusy(true);
    setErrors({});
    const body = JSON.stringify({ title: d.title, date: d.date, time: d.time, typeId: d.typeId, platformIds: d.platformIds, caption: d.caption, notes: d.notes });
    try {
      const r = await api<{ ok: boolean; errors?: Record<string, string> }>(d.id ? `/api/mini/calendar/${d.id}` : "/api/mini/calendar", { method: d.id ? "PATCH" : "POST", body });
      if (!r.ok) { setErrors(r.errors ?? {}); onError("لطفاً موارد مشخص‌شده را اصلاح کنید."); return; }
      await onSaved(d.id ? "تغییرات ذخیره شد" : "به تقویم اضافه شد", d.date);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelItem = () => {
    const run = async () => {
      setBusy(true);
      try { await api(`/api/mini/calendar/${d.id}`, { method: "DELETE" }); await onSaved("محتوا لغو شد"); }
      catch (e) { onError((e as Error).message); }
      finally { setBusy(false); }
    };
    const msg = "این محتوا لغو شود؟ در تاریخچه و پنل به‌عنوان لغوشده باقی می‌ماند.";
    const t = tg();
    if (t?.showConfirm) t.showConfirm(msg, (ok) => { if (ok) void run(); });
    else if (window.confirm(msg)) void run();
  };

  const markPub = async (platformId: string, status: "published" | "not_published") => {
    setBusy(true);
    try {
      await api(`/api/mini/calendar/${d.id}/publication`, { method: "POST", body: JSON.stringify({ platformId, status, reason: "other" }) });
      await onSaved(status === "published" ? "انتشار ثبت شد" : "ثبت شد: منتشر نشد", d.date);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand";
  const err = (k: string) => errors[k] && <p className="mt-1 text-xs text-accent">{errors[k]}</p>;
  const canReport = !!item && item.status !== "cancelled" && item.date <= week.today;

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-slate-100">
      <div className="flex items-center justify-between bg-dark px-4 py-3 text-white">
        <button onClick={onClose} className="text-sm text-white/80">انصراف</button>
        <h2 className="text-sm font-bold">{d.id ? "ویرایش محتوا" : "محتوای جدید"}</h2>
        <button onClick={submit} disabled={busy} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium disabled:opacity-50">{busy ? "…" : "ذخیره"}</button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 pb-16">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">عنوان *</span>
          <input className={input} value={d.title} onChange={(e) => set("title", e.target.value)} placeholder="مثلاً ریلز معرفی محصول هفته" maxLength={200} />
          {err("title")}
        </label>
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-600">تاریخ انتشار *</span>
          <JalaliDate value={d.date} onChange={(v) => set("date", v)} />
          {err("publish_date")}
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">ساعت (اختیاری)</span>
          <input type="time" dir="ltr" className={input} value={d.time} onChange={(e) => set("time", e.target.value)} />
          {err("publish_time")}
        </label>
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-600">پلتفرم‌ها *</span>
          <div className="flex flex-wrap gap-2">
            {week.platforms.map((p) => {
              const on = d.platformIds.includes(p.id);
              return (
                <button key={p.id} type="button" onClick={() => togglePlatform(p.id)}
                  className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700"}`}>
                  {on ? "✓ " : ""}{p.name}
                </button>
              );
            })}
          </div>
          {err("platform_ids")}
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">نوع محتوا</span>
          <select className={input} value={d.typeId} onChange={(e) => set("typeId", e.target.value)}>
            <option value="">—</option>
            {week.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">کپشن / متن</span>
          <textarea className={`${input} min-h-24`} value={d.caption} onChange={(e) => set("caption", e.target.value)} maxLength={5000} />
          {err("caption")}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">یادداشت</span>
          <textarea className={`${input} min-h-16`} value={d.notes} onChange={(e) => set("notes", e.target.value)} maxLength={5000} />
        </label>

        {canReport && item && (
          <div className="rounded-xl bg-white p-3">
            <div className="mb-2 text-xs font-medium text-slate-600">وضعیت انتشار</div>
            <ul className="space-y-2">
              {item.platforms.map((p) => {
                const st = pubOf(p.status);
                return (
                  <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>{p.name} <span className={`ms-1 rounded-full px-2 py-0.5 text-[11px] ${st.cls}`}>{st.icon} {st.label}</span></span>
                    <span className="flex gap-1">
                      <button disabled={busy} onClick={() => markPub(p.id, "published")} className="rounded-lg bg-emerald-600 px-2 py-1 text-xs text-white">منتشر شد</button>
                      <button disabled={busy} onClick={() => markPub(p.id, "not_published")} className="rounded-lg bg-slate-200 px-2 py-1 text-xs text-slate-700">نشد</button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {item && (
          <p className="text-xs text-slate-500">مرحله: {item.stage}{item.publisher ? ` · مسئول انتشار: ${item.publisher}` : ""}</p>
        )}
        {item && item.status !== "cancelled" && (
          <button onClick={cancelItem} disabled={busy} className="w-full rounded-xl border border-red-200 bg-white py-2.5 text-sm text-red-700">لغو این محتوا</button>
        )}
      </div>
    </div>
  );
}
