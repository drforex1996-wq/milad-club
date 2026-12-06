import Link from "next/link";
import { ModuleOff } from "@/components/module-off";
import { Badge, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { ideaCounts, IDEA_STATUSES, listIdeas, type IdeaStatus } from "@/lib/repo/ideas";
import { memberOptions } from "@/lib/repo/members";
import { formatJalali, toPersianDigits } from "@/lib/time";

type SP = Record<string, string | undefined>;
const tone = { new: "blue", needs_info: "amber", approved: "green", rejected: "red", archived: "gray", converted: "green", draft: "gray" } as const;

export default async function IdeasPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  if (!(await moduleOn("idea_bank"))) return <><PageHeader title="بانک ایده" /><ModuleOff name="بانک ایده" /></>;
  const sp = await searchParams;
  const status = IDEA_STATUSES.some((s) => s.value === sp.status) ? (sp.status as IdeaStatus) : sp.status === "all" ? undefined : "new";
  const db = getDb();
  const [rows, counts, people] = await Promise.all([
    listIdeas(db, { status, q: sp.q?.slice(0, 100) || undefined, userId: isUuid(sp.person) ? sp.person : undefined }),
    ideaCounts(db), memberOptions(db),
  ]);
  const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
  return (
    <>
      <PageHeader title="بانک ایده" description="ایده‌هایی که اعضا از طریق ربات ثبت کرده‌اند. ایده را تأیید، رد، بایگانی یا به وظیفه و تقویم محتوایی تبدیل کنید." />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        {[{ value: "all", label: "همه", emoji: "" }, ...IDEA_STATUSES].map((s) => (
          <Link key={s.value} href={`/ideas?status=${s.value}`} className={`rounded-lg border px-3 py-1.5 ${(status ?? "all") === s.value ? "border-brand bg-brand/10" : "border-slate-300 dark:border-slate-700"}`}>
            {s.label}{s.value !== "all" && <> ({toPersianDigits(counts[s.value] ?? 0)})</>}
          </Link>
        ))}
        <form className="ms-auto flex gap-2">
          <input type="hidden" name="status" value={sp.status ?? "new"} />
          <input name="q" defaultValue={sp.q} placeholder="جست‌وجو" className={sel} />
          <select name="person" defaultValue={sp.person ?? ""} className={sel} aria-label="ثبت‌کننده"><option value="">همه اعضا</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
          <button className={sel}>فیلتر</button>
        </form>
      </div>
      {rows.length === 0 ? <EmptyState title="ایده‌ای در این وضعیت نیست." /> : (
        <table className={tableCls.table}>
          <thead><tr>{["عنوان", "ثبت‌کننده", "پلتفرم", "نوع", "کمپین", "وضعیت", "تاریخ ثبت"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={tableCls.td}><Link href={`/ideas/${r.id}`} className="font-medium hover:text-brand">{r.title}</Link></td>
                <td className={tableCls.td}>{r.submitter}</td>
                <td className={tableCls.td}>{r.platform ?? "—"}</td>
                <td className={tableCls.td}>{r.content_type ?? "—"}</td>
                <td className={tableCls.td}>{r.campaign ?? "—"}</td>
                <td className={tableCls.td}><Badge tone={tone[r.status]}>{IDEA_STATUSES.find((s) => s.value === r.status)?.label ?? r.status}</Badge></td>
                <td className={`${tableCls.td} text-xs`}>{formatJalali(r.created_at, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
