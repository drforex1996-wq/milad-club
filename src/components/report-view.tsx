import Link from "next/link";
import type { ReportData } from "@/lib/phase4/reports";
import { BLOCKER_CATEGORIES } from "@/lib/repo/tasks";
import { formatJalali } from "@/lib/time";
import { Card, StatCard, tableCls } from "./ui";

const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("fa-IR"));
const pc = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("fa-IR")}٪`);
const d = (iso: string) => formatJalali(`${iso.slice(0, 10)}T12:00:00Z`);
const delta = (v: number | null | undefined, unit = "") =>
  v === null || v === undefined ? <span className="text-slate-400">—</span>
  : <span className={v > 0 ? "text-emerald-700" : v < 0 ? "text-red-700" : "text-slate-500"}>{v > 0 ? "▲ +" : v < 0 ? "▼ " : "= "}{Math.abs(v).toLocaleString("fa-IR")}{unit}</span>;

/** Full management report (spec 22) rendered from a stored snapshot. */
export function ReportView({ data }: { data: ReportData }) {
  const c = data.current;
  const cmp = data.comparison;
  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500">بازه: {d(c.from)} تا {d(c.to)} (وقت تهران) · تهیه: {formatJalali(c.generated_at, true)} · آمار انتشار بر پایه گزارش ثبت‌شده اعضاست.</p>

      <section>
        <h2 className="mb-3 font-semibold">خلاصه مدیریتی</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="اعضای فعال" value={c.team.active_members} />
          <StatCard label="وظایف برنامه‌ریزی‌شده" value={c.tasks.planned} />
          <StatCard label="وظایف تکمیل‌شده" value={c.tasks.completed} />
          <StatCard label="وظایف عقب‌افتاده" value={c.tasks.overdue_open} tone={c.tasks.overdue_open ? "warn" : undefined} />
          <StatCard label="تحقق برنامه (تحویل به‌موقع)" value={pc(c.tasks.on_time_rate)} />
          <StatCard label="موانع باز" value={c.decisions_needed.open_blockers} />
          <StatCard label="درخواست تغییر زمان" value={c.decisions_needed.time_requests} />
          <StatCard label="منتظر تأیید مدیر" value={c.decisions_needed.pending_approvals} />
        </div>
        {c.blockers.categories.length > 0 && <p className="mt-2 text-sm">مهم‌ترین موانع: {c.blockers.categories.slice(0, 5).map((x) => `${BLOCKER_CATEGORIES.find((b) => b.value === x.category)?.label ?? x.category} (${n(x.n)})`).join("، ")}</p>}
      </section>

      <Card title="عملکرد محتوا">
        <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          {[["برنامه‌ریزی‌شده (یکتا)", c.content.planned_unique], ["تولیدشده", c.content.produced], ["آماده انتشار", c.content.ready], ["منتشرشده (یکتا)", c.content.published_unique],
            ["منتشرنشده (یکتا)", c.content.not_published_unique], ["انتشار با تأخیر", c.content.late_slots], ["انتشار بدون گزارش", c.content.unreported_slots], ["خارج از تقویم", c.content.off_calendar]]
            .map(([l, v]) => <div key={String(l)}><div className="text-xs text-slate-500">{l}</div><div className="text-lg font-semibold">{n(v as number)}</div></div>)}
        </div>
        <p className="mt-3 text-sm">تحقق تقویم: <b>{pc(c.content.calendar_achievement)}</b> — {n(c.content.published_slots)} انتشار انجام‌شده از {n(c.content.eligible_slots)} انتشار گزارش‌شده واجد شرایط ({n(c.content.planned_slots)} انتشار برنامه‌ریزی‌شده). خوداظهاری: {n(c.content.self_reported)} · تأییدشده توسط ادمین: {n(c.content.verified)}</p>
      </Card>

      <Card title="تفکیک پلتفرم">
        <div className="overflow-x-auto">
          <table className={tableCls.table}>
            <thead><tr>{["پلتفرم", "برنامه‌ریزی‌شده", "منتشرشده", "با تأخیر", "منتشرنشده", "بدون گزارش"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
            <tbody>{c.platforms.map((p) => <tr key={p.platform_id}><td className={tableCls.td}>{p.platform}</td>{[p.planned, p.published, p.published_late, p.not_published, p.unreported].map((v, i) => <td key={i} className={tableCls.td}>{n(v)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Card>

      <Card title="عملکرد فردی">
        <div className="overflow-x-auto">
          <table className={tableCls.table}>
            <thead><tr>{["عضو", "وظایف", "تکمیل", "به‌موقع", "محتوا", "کیفیت", "اصلاح", "گزارش روزانه", "موانع", "تأخیر قابل انتساب"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
            <tbody>
              {c.members.map((m) => (
                <tr key={m.user_id}>
                  <td className={tableCls.td}><Link href={`/performance/${m.user_id}?from=${c.from}&to=${c.to}`} className="hover:text-brand">{m.name}</Link></td>
                  <td className={tableCls.td}>{n(m.tasks_assigned)}</td><td className={tableCls.td}>{n(m.tasks_completed)}</td>
                  <td className={tableCls.td}>{pc(m.on_time_rate)}</td><td className={tableCls.td}>{n(m.content_produced)}</td>
                  <td className={tableCls.td}>{n(m.avg_quality)}</td><td className={tableCls.td}>{n(m.corrections)}</td>
                  <td className={tableCls.td}>{pc(m.reporting_rate)}</td><td className={tableCls.td}>{n(m.blockers)}</td><td className={tableCls.td}>{n(m.attributable_delays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">تأخیرهایی که مانع ثبت‌شده از نوع تأیید، وابستگی، مشکل فنی یا کمبود منابع دارند، به حساب فرد نوشته نمی‌شوند. این شاخص‌ها به‌تنهایی مبنای تصمیم استخدامی نیستند.</p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="عملکرد مدیریتی">
          <ul className="space-y-1 text-sm">
            <li>تأییدهای انجام‌شده: {n(c.management.approved)}</li>
            <li>درخواست‌های اصلاح: {n(c.management.changes_requested)}</li>
            <li>رد: {n(c.management.rejected)}</li>
            <li>موارد منتظر تصمیم: {n(c.management.pending)}</li>
            <li>میانگین زمان تصمیم‌گیری: {c.management.avg_decision_minutes === null ? "—" : `${n(Math.round(c.management.avg_decision_minutes / 6) / 10)} ساعت`}</li>
            <li>انتشارهای معوق به دلیل تأیید: {n(c.management.approval_delayed_publications)}</li>
          </ul>
        </Card>
        <Card title="مقایسه با دوره قبل">
          <ul className="space-y-1 text-sm">
            <li>تعداد محتوا: {delta(cmp.content)}</li>
            <li>تعداد انتشار: {delta(cmp.publications)}</li>
            <li>تحقق تقویم: {delta(cmp.calendar_achievement, "٪")}</li>
            <li>تحویل به‌موقع: {delta(cmp.on_time_rate, "٪")}</li>
            <li>کیفیت خروجی: {delta(cmp.quality)}</li>
            <li>تعداد تأخیرها: {delta(cmp.delays)}</li>
            <li>مشارکت در گزارش‌دهی: {delta(cmp.participation, "٪")}</li>
          </ul>
        </Card>
      </div>

      <Card title="چشم‌انداز دوره بعد">
        <div className="grid gap-6 text-sm md:grid-cols-2">
          <div>
            <h3 className="mb-1 font-medium">محتواها ({n(data.outlook.content.length)})</h3>
            <ul className="space-y-0.5">{data.outlook.content.slice(0, 12).map((x) => <li key={x.id}><Link href={`/calendar/${x.id}`} className="hover:text-brand">{x.title}</Link> <span className="text-xs text-slate-500">· {d(x.publish_date)} · {x.stage}</span></li>)}</ul>
            {data.outlook.campaigns.length > 0 && <><h3 className="mb-1 mt-3 font-medium">کمپین‌های پیش رو</h3><ul>{data.outlook.campaigns.map((x, i) => <li key={i}>{x.name}</li>)}</ul></>}
          </div>
          <div>
            <h3 className="mb-1 font-medium">وظایف مهم</h3>
            <ul className="space-y-0.5">{data.outlook.important_tasks.map((t, i) => <li key={i}>{t.title} <span className="text-xs text-slate-500">· {t.assignee ?? "—"} · {formatJalali(t.deadline, true)}</span></li>)}</ul>
            <h3 className="mb-1 mt-3 font-medium">ددلاین‌های حساس</h3>
            <ul className="space-y-0.5">{data.outlook.sensitive_deadlines.map((t, i) => <li key={i}>{t.title} <span className="text-xs text-slate-500">· {formatJalali(t.deadline, true)}</span></li>)}</ul>
            {data.outlook.risks.length > 0 && <><h3 className="mb-1 mt-3 font-medium text-accent">ریسک‌های قابل مشاهده</h3><ul>{data.outlook.risks.map((r, i) => <li key={i}>• {r}</li>)}</ul></>}
          </div>
        </div>
      </Card>

      {data.ai && <Card title="🤖 تحلیل هوشمند"><p className="whitespace-pre-line text-sm leading-7">{data.ai}</p><p className="mt-2 text-xs text-slate-500">این تحلیل پیشنهادی است و فقط بر پایه داده‌های همین گزارش تهیه شده است.</p></Card>}
    </div>
  );
}

/** Small accessible bar chart (no library). */
export function BarChart({ points, max, unit = "" }: { points: { label: string; value: number | null }[]; max?: number; unit?: string }) {
  const top = max ?? Math.max(1, ...points.map((p) => p.value ?? 0));
  return (
    <div className="flex h-40 items-end gap-2" role="img" aria-label={points.map((p) => `${p.label}: ${p.value ?? "—"}${unit}`).join("، ")}>
      {points.map((p, i) => (
        <div key={i} className="flex flex-1 flex-col items-center gap-1">
          <span className="text-[10px] text-slate-500">{p.value === null ? "—" : `${p.value.toLocaleString("fa-IR")}${unit}`}</span>
          <div className="w-full rounded-t bg-brand/80" style={{ height: `${p.value === null ? 0 : Math.max(2, (p.value / top) * 110)}px` }} />
          <span className="text-[10px] text-slate-500">{p.label}</span>
        </div>
      ))}
    </div>
  );
}
