"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

export interface BoardItem {
  id: string;
  title: string;
  date: string;
  time: string | null;
  stage: string;
  stageName: string;
  status: string;
  platforms: string[];
  pub: string; // e.g. "2/3"
}

const stageTone = (status: string, stage: string) =>
  status === "cancelled" ? "bg-slate-200 text-slate-500 line-through dark:bg-slate-800"
  : status === "done" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
  : stage === "publication" ? "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100"
  : "bg-amber-50 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100";

function Chip({ item, draggable }: { item: BoardItem; draggable: boolean }) {
  return (
    <Link
      href={`/calendar/${item.id}`}
      draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", item.id); e.dataTransfer.effectAllowed = "move"; }}
      className={`block truncate rounded-md px-1.5 py-1 text-[11px] leading-tight ${stageTone(item.status, item.stage)} ${draggable ? "cursor-grab" : ""}`}
      title={`${item.title} — ${item.stageName}${item.platforms.length ? ` — ${item.platforms.join("، ")}` : ""}`}
    >
      {item.time && <span className="ltr me-1 opacity-70">{item.time}</span>}
      {item.title}
    </Link>
  );
}

/** Month grid with drag & drop between days. */
export function MonthBoard({ weeks, items, today, header, move }: {
  weeks: (string | null)[][];
  items: BoardItem[];
  today: string;
  header: string[];
  move: (id: string, date: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [list, setList] = useState(items);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const byDate = (d: string) => list.filter((i) => i.date === d);

  const drop = (date: string, id: string) => {
    const item = list.find((i) => i.id === id);
    if (!item || item.date === date) return;
    const previous = list;
    setList(list.map((i) => (i.id === id ? { ...i, date } : i)));
    start(async () => {
      const r = await move(id, date);
      if (!r.ok) { setList(previous); setError(r.message ?? "جابه‌جایی انجام نشد."); } else setError(null);
    });
  };

  return (
    <div>
      {error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className={`overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${pending ? "opacity-70" : ""}`}>
        <div className="grid min-w-[760px] grid-cols-7">
          {header.map((h) => <div key={h} className="border-b border-slate-200 px-2 py-2 text-center text-xs font-semibold text-slate-500 dark:border-slate-800">{h}</div>)}
          {weeks.flat().map((d, i) => (
            <div
              key={d ?? `pad-${i}`}
              onDragOver={d ? (e) => { e.preventDefault(); setOver(d); } : undefined}
              onDragLeave={() => setOver(null)}
              onDrop={d ? (e) => { e.preventDefault(); setOver(null); drop(d, e.dataTransfer.getData("text/plain")); } : undefined}
              className={`min-h-24 border-b border-s border-slate-100 p-1 dark:border-slate-800 ${!d ? "bg-slate-50 dark:bg-slate-950" : ""} ${over === d ? "bg-brand/10" : ""}`}
            >
              {d && (
                <>
                  <div className="mb-1 flex items-center justify-between">
                    <span className={`text-xs ${d === today ? "rounded-full bg-brand px-1.5 text-white" : "text-slate-500"}`}>
                      {new Intl.DateTimeFormat("fa-IR-u-ca-persian", { day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`))}
                    </span>
                    <Link href={`/calendar/new?date=${d}`} className="text-xs text-slate-300 hover:text-brand" aria-label="محتوای جدید">+</Link>
                  </div>
                  <div className="space-y-1">{byDate(d).map((it) => <Chip key={it.id} item={it} draggable />)}</div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">برای تغییر تاریخ، محتوا را بکشید و روی روز دیگر رها کنید. افراد مرتبط از تغییر مطلع می‌شوند.</p>
    </div>
  );
}

/** Kanban by workflow stage with drag & drop. */
export function KanbanBoard({ stages, items, setStage }: {
  stages: { key: string; name: string }[];
  items: BoardItem[];
  setStage: (id: string, stage: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [list, setList] = useState(items);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const drop = (stage: string, id: string) => {
    const item = list.find((i) => i.id === id);
    if (!item || item.stage === stage) return;
    const previous = list;
    setList(list.map((i) => (i.id === id ? { ...i, stage, stageName: stages.find((s) => s.key === stage)?.name ?? stage } : i)));
    start(async () => {
      const r = await setStage(id, stage);
      if (!r.ok) { setList(previous); setError(r.message ?? "تغییر مرحله انجام نشد."); } else setError(null);
    });
  };
  return (
    <div>
      {error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {stages.map((s) => (
          <div key={s.key} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); drop(s.key, e.dataTransfer.getData("text/plain")); }}
            className="w-56 shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 flex justify-between px-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>{s.name}</span><span>{list.filter((i) => i.stage === s.key).length.toLocaleString("fa-IR")}</span>
            </div>
            <div className="space-y-1.5">
              {list.filter((i) => i.stage === s.key).map((it) => (
                <div key={it.id} draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", it.id)}
                  className="cursor-grab rounded-lg border border-slate-200 bg-white p-2 text-xs shadow-sm dark:border-slate-700 dark:bg-slate-800">
                  <Link href={`/calendar/${it.id}`} className="font-medium hover:text-brand">{it.title}</Link>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {new Intl.DateTimeFormat("fa-IR-u-ca-persian", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${it.date}T12:00:00Z`))}
                    {it.platforms.length > 0 && ` · ${it.platforms.join("، ")}`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">کشیدن کارت بین ستون‌ها، مرحله را مستقیماً تغییر می‌دهد و در تاریخچه ثبت می‌شود.</p>
    </div>
  );
}
