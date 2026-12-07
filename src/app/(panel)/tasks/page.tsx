import Link from "next/link";
import { ModuleOff } from "@/components/module-off";
import { Badge, ButtonLink, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { PRIORITIES, TASK_STATUSES, type TaskStatus } from "@/lib/calendar/validation";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { memberOptions } from "@/lib/repo/members";
import { listTasks, type TaskFilters } from "@/lib/repo/tasks";
import { describeRecurrence, parseRecurrence } from "@/lib/tasks/recurrence";
import { formatJalali, toPersianDigits } from "@/lib/time";

type SP = Record<string, string | undefined>;
const priorityTone = { low: "gray", normal: "gray", high: "amber", urgent: "red" } as const;

export default async function TasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  if (!(await moduleOn("task_management"))) return <><PageHeader title="وظایف" /><ModuleOff name="مدیریت وظایف" /></>;
  const sp = await searchParams;
  const status = (["open", "overdue", ...TASK_STATUSES.map((s) => s.value)] as string[]).includes(sp.status ?? "") ? (sp.status as TaskFilters["status"]) : sp.status === "all" ? undefined : "open";
  const view = sp.view === "board" ? "board" : sp.view === "recurring" ? "recurring" : "list";
  const db = getDb();
  const [tasks, people] = await Promise.all([
    listTasks(db, { status: view === "board" ? undefined : status, assigneeId: isUuid(sp.person) ? sp.person : undefined, q: sp.q?.slice(0, 100) || undefined, includeTemplates: view === "recurring" }),
    memberOptions(db),
  ]);
  const rows = view === "recurring" ? tasks.filter((t) => t.recurrence) : tasks.filter((t) => !t.recurrence);
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
  const tab = (v: string, label: string) => <Link href={`/tasks?view=${v}`} className={`px-3 py-1.5 ${view === v ? "bg-brand text-white" : "bg-white dark:bg-slate-900"}`}>{label}</Link>;

  return (
    <>
      <PageHeader title="وظایف" description={`${toPersianDigits(rows.length)} مورد`} actions={<ButtonLink href="/tasks/new">+ وظیفه جدید</ButtonLink>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-700">{tab("list", "فهرست")}{tab("board", "کانبان")}{tab("recurring", "تکرارشونده")}</div>
        <form className="ms-auto flex flex-wrap gap-2">
          <input type="hidden" name="view" value={view} />
          <input name="q" defaultValue={sp.q} placeholder="جست‌وجو" className={sel} />
          <select name="person" defaultValue={sp.person ?? ""} className={sel} aria-label="مسئول"><option value="">همه اعضا</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
          {view === "list" && (
            <select name="status" defaultValue={sp.status ?? "open"} className={sel} aria-label="وضعیت">
              <option value="open">باز</option><option value="overdue">عقب‌افتاده</option><option value="all">همه</option>
              {TASK_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          )}
          <button className="rounded-lg bg-brand px-3 py-1.5 text-sm text-white">فیلتر</button>
        </form>
      </div>

      {rows.length === 0 ? <EmptyState title="وظیفه‌ای پیدا نشد." /> : view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {TASK_STATUSES.map((s) => (
            <div key={s.value} className="w-60 shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 px-1 text-xs font-semibold">{s.emoji} {s.label} ({toPersianDigits(rows.filter((t) => t.status === s.value).length)})</div>
              <div className="space-y-1.5">
                {rows.filter((t) => t.status === (s.value as TaskStatus)).slice(0, 50).map((t) => (
                  <Link key={t.id} href={`/tasks/${t.id}`} className="block rounded-lg border border-slate-200 bg-white p-2 text-xs hover:border-brand dark:border-slate-700 dark:bg-slate-800">
                    <div className="font-medium">{t.title}</div>
                    <div className="mt-1 text-slate-500">{t.assignee ?? "—"}{t.deadline && ` · ${formatJalali(t.deadline, true)}`}{t.overdue && " ⚠️"}</div>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead><tr>{["عنوان", "مسئول", "اولویت", view === "recurring" ? "تکرار" : "ددلاین", "وضعیت", "پیشرفت"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((t) => {
                const st = TASK_STATUSES.find((s) => s.value === t.status)!;
                const rule = parseRecurrence(t.recurrence);
                return (
                  <tr key={t.id} className={t.overdue ? "bg-red-50/50 dark:bg-red-950/20" : ""}>
                    <td className={tableCls.td}>
                      <Link href={`/tasks/${t.id}`} className="font-medium hover:text-brand">{t.title}</Link>
                      {t.parent_title && <div className="text-xs text-slate-500">زیرمجموعه: {t.parent_title}</div>}
                      {t.depends_on.length > 0 && <div className="text-xs text-slate-500">🔗 {t.depends_on.map((d) => d.title).join("، ")}</div>}
                    </td>
                    <td className={tableCls.td}>{t.assignee ?? "—"}</td>
                    <td className={tableCls.td}><Badge tone={priorityTone[t.priority]}>{PRIORITIES.find((p) => p.value === t.priority)?.label}</Badge></td>
                    <td className={`${tableCls.td} text-xs`}>{view === "recurring" ? (rule ? describeRecurrence(rule) : "—") : t.deadline ? formatJalali(t.deadline, true) : "—"}{t.overdue && <Badge tone="red">عقب‌افتاده</Badge>}</td>
                    <td className={tableCls.td}>{st.emoji} {st.label}</td>
                    <td className={tableCls.td}>{toPersianDigits(t.progress)}٪</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
