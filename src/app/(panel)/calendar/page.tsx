import Link from "next/link";
import { ModuleOff } from "@/components/module-off";
import { Badge, ButtonLink, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { addDays, isIsoDate, tehranNow, weekStart } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { jalaliMonth, monthGrid, shiftMonth, toJalali, WEEK_HEADER } from "@/lib/jalali";
import { isUuid } from "@/lib/members/validation";
import { listPlatforms } from "@/lib/repo/catalog";
import { contentTypes, listContent, listStages, type ContentRow } from "@/lib/repo/content";
import { memberOptions } from "@/lib/repo/members";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { moveContentAction, setStageAction } from "./actions";
import { KanbanBoard, MonthBoard, type BoardItem } from "./board";

type SP = Record<string, string | undefined>;
const VIEWS = [["month", "ماهانه"], ["week", "هفتگی"], ["day", "روزانه"], ["kanban", "کانبان"], ["timeline", "زمانی"], ["table", "جدول"]] as const;

function toItem(c: ContentRow): BoardItem {
  const done = c.platforms.filter((p) => p.status === "published" || p.status === "published_late").length;
  return { id: c.id, title: c.title, date: c.publish_date, time: c.publish_time, stage: c.stage, stageName: c.stage_name, status: c.status,
    platforms: c.platforms.map((p) => p.name), pub: `${done}/${c.platforms.length}` };
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  if (!(await moduleOn("content_calendar"))) return <><PageHeader title="تقویم محتوایی" /><ModuleOff name="تقویم محتوایی" /></>;
  const sp = await searchParams;
  const view = VIEWS.some(([v]) => v === sp.view) ? sp.view! : "month";
  const today = tehranNow().date;
  const anchor = sp.d && isIsoDate(sp.d) ? sp.d : today;
  const j = sp.m && /^\d{4}-\d{1,2}$/.test(sp.m) ? { jy: Number(sp.m.split("-")[0]), jm: Number(sp.m.split("-")[1]) } : toJalali(anchor);
  const month = jalaliMonth(j.jy, j.jm);

  let from: string, to: string;
  if (view === "week") { from = weekStart(anchor); to = addDays(from, 6); }
  else if (view === "day") { from = anchor; to = anchor; }
  else { from = month.first; to = addDays(month.first, month.days - 1); }

  const db = getDb();
  const filters = {
    platformId: isUuid(sp.platform) ? sp.platform : undefined,
    typeId: isUuid(sp.type) ? sp.type : undefined,
    userId: isUuid(sp.person) ? sp.person : undefined,
    stage: sp.stage && /^[a-z0-9_]+$/.test(sp.stage) ? sp.stage : undefined,
  };
  const [content, platforms, types, people, stages] = await Promise.all([
    listContent(db, { from, to, ...filters, includeCancelled: view === "table" }), listPlatforms(db), contentTypes(db), memberOptions(db), listStages(db),
  ]);

  const qs = (patch: SP) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
    return `/calendar?${p}`;
  };
  const prev = view === "week" ? { d: addDays(from, -7) } : view === "day" ? { d: addDays(anchor, -1) } : (() => { const m = shiftMonth(j.jy, j.jm, -1); return { m: `${m.jy}-${m.jm}`, d: undefined }; })();
  const next = view === "week" ? { d: addDays(from, 7) } : view === "day" ? { d: addDays(anchor, 1) } : (() => { const m = shiftMonth(j.jy, j.jm, 1); return { m: `${m.jy}-${m.jm}`, d: undefined }; })();
  const title = view === "day" ? formatJalali(`${anchor}T12:00:00Z`) : view === "week" ? `هفته ${formatJalali(`${from}T12:00:00Z`)}` : month.label;
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
  const byDate = new Map<string, ContentRow[]>();
  for (const c of content) byDate.set(c.publish_date, [...(byDate.get(c.publish_date) ?? []), c]);

  return (
    <>
      <PageHeader title="تقویم محتوایی" description={`${toPersianDigits(content.length)} محتوا در این بازه`}
        actions={<><ButtonLink href="/calendar/import" variant="secondary">ورود از CSV</ButtonLink><ButtonLink href="/calendar/new">+ محتوای جدید</ButtonLink></>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-700">
          {VIEWS.map(([v, label]) => <Link key={v} href={qs({ view: v })} className={`px-3 py-1.5 ${v === view ? "bg-brand text-white" : "bg-white hover:bg-slate-50 dark:bg-slate-900"}`}>{label}</Link>)}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={qs(prev)} className="rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700">→</Link>
          <span className="min-w-32 text-center font-semibold">{title}</span>
          <Link href={qs(next)} className="rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700">←</Link>
          <Link href={qs({ d: today, m: undefined })} className="text-brand hover:underline">امروز</Link>
        </div>
        <form className="ms-auto flex flex-wrap gap-2">
          <input type="hidden" name="view" value={view} />
          {sp.m && <input type="hidden" name="m" value={sp.m} />}
          {sp.d && <input type="hidden" name="d" value={sp.d} />}
          <select name="platform" defaultValue={sp.platform ?? ""} className={sel} aria-label="پلتفرم"><option value="">همه پلتفرم‌ها</option>{platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <select name="type" defaultValue={sp.type ?? ""} className={sel} aria-label="نوع"><option value="">همه انواع</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <select name="person" defaultValue={sp.person ?? ""} className={sel} aria-label="عضو"><option value="">همه اعضا</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
          <select name="stage" defaultValue={sp.stage ?? ""} className={sel} aria-label="مرحله"><option value="">همه مراحل</option>{stages.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</select>
          <button className="rounded-lg bg-brand px-3 py-1.5 text-sm text-white">فیلتر</button>
        </form>
      </div>

      {view === "month" && <MonthBoard key={`${from}-${content.length}`} weeks={monthGrid(j.jy, j.jm)} items={content.map(toItem)} today={today} header={WEEK_HEADER} move={moveContentAction} />}

      {view === "kanban" && <KanbanBoard key={`${from}-${content.length}`} stages={stages.filter((s) => s.is_active)} items={content.filter((c) => c.status !== "cancelled").map(toItem)} setStage={setStageAction} />}

      {(view === "week" || view === "day" || view === "timeline") && (
        content.length === 0 ? <EmptyState title="محتوایی در این بازه نیست." /> : (
          <div className="space-y-4">
            {[...byDate.entries()].map(([date, items]) => (
              <section key={date} className="relative border-s-2 border-brand/30 ps-4">
                <h3 className="mb-2 text-sm font-semibold">{formatJalali(`${date}T12:00:00Z`)}{date === today && <Badge tone="blue">امروز</Badge>}</h3>
                <div className="grid gap-2 md:grid-cols-2">
                  {items.map((c) => (
                    <Link key={c.id} href={`/calendar/${c.id}`} className="rounded-xl border border-slate-200 bg-white p-3 text-sm hover:border-brand dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex justify-between gap-2"><span className="font-medium">{c.title}</span>{c.publish_time && <span className="ltr text-xs text-slate-500">{c.publish_time}</span>}</div>
                      <div className="mt-1 flex flex-wrap gap-1 text-xs text-slate-500">
                        <Badge tone={c.status === "done" ? "green" : c.status === "cancelled" ? "gray" : "amber"}>{c.stage_name}</Badge>
                        {c.platforms.map((p) => <Badge key={p.id} tone={p.status === "published" || p.status === "published_late" ? "green" : p.status ? "red" : "gray"}>{p.name}</Badge>)}
                        {c.producer && <span>· {c.producer}</span>}
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )
      )}

      {view === "table" && (
        content.length === 0 ? <EmptyState title="محتوایی در این بازه نیست." /> : (
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead><tr>{["تاریخ", "عنوان", "نوع", "پلتفرم‌ها", "مرحله", "تولید", "انتشار", "وضعیت انتشار"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
              <tbody>
                {content.map((c) => (
                  <tr key={c.id}>
                    <td className={`${tableCls.td} whitespace-nowrap text-xs`}>{formatJalali(`${c.publish_date}T12:00:00Z`)} {c.publish_time && <span className="ltr">{c.publish_time}</span>}</td>
                    <td className={tableCls.td}><Link href={`/calendar/${c.id}`} className="font-medium hover:text-brand">{c.title}</Link>{c.status === "cancelled" && <Badge>لغوشده</Badge>}</td>
                    <td className={tableCls.td}>{c.content_type ?? "—"}</td>
                    <td className={tableCls.td}>{c.platforms.map((p) => p.name).join("، ") || "—"}</td>
                    <td className={tableCls.td}>{c.stage_name}</td>
                    <td className={tableCls.td}>{c.producer ?? "—"}</td>
                    <td className={tableCls.td}>{c.publisher ?? "—"}</td>
                    <td className={tableCls.td}>{toItem(c).pub}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </>
  );
}
