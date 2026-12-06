import { ActionForm } from "@/components/form";
import { ModuleOff } from "@/components/module-off";
import { Badge, Card, EmptyState, PageHeader, tableCls } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { distributionRecipients, listDistributions, listGroups } from "@/lib/repo/media";
import { formatJalali, toPersianDigits } from "@/lib/time";
import { groupAction, retryRecipientAction } from "../approvals/actions";

const RS: Record<string, [string, "green" | "red" | "amber" | "blue" | "gray"]> = {
  pending: ["در انتظار", "amber"], sent: ["ارسال‌شده", "blue"], failed: ["ناموفق", "red"], retrying: ["تلاش مجدد", "amber"], acknowledged: ["مشاهده‌شده", "green"],
};
const AUD: Record<string, string> = { all: "همه اعضا", admins: "ادمین‌ها", job_title: "عنوان شغلی", users: "افراد منتخب", group: "گروه", manager: "مدیر مستقیم", publisher: "مسئول انتشار" };

export default async function MediaPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  await requireAdmin();
  if (!(await moduleOn("smart_media_distribution"))) return <><PageHeader title="توزیع رسانه" /><ModuleOff name="توزیع هوشمند رسانه" /></>;
  const { d } = await searchParams;
  const db = getDb();
  const [list, groups] = await Promise.all([listDistributions(db), listGroups(db)]);
  const selected = d && list.some((x) => x.id === d) ? d : list[0]?.id;
  const recipients = selected ? await distributionRecipients(db, selected) : [];
  return (
    <>
      <PageHeader title="توزیع رسانه" description="فایل‌ها روی سرور ذخیره نمی‌شوند؛ تلگرام آن‌ها را نگه می‌دارد و فقط شناسه‌ها اینجا ثبت می‌شود. «ارسال‌شده» یعنی پذیرش توسط تلگرام؛ «مشاهده‌شده» فقط با دکمه گیرنده ثبت می‌شود. مجوز ارسال رسانه و ارسال گروهی در صفحه هر عضو تنظیم می‌شود." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="ارسال‌ها" className="lg:col-span-2">
          {list.length === 0 ? <EmptyState title="هنوز ارسالی انجام نشده است." /> : (
            <div className="overflow-x-auto">
              <table className={tableCls.table}>
                <thead><tr>{["زمان", "فرستنده", "هدف", "فایل", "وضعیت گیرندگان"].map((h) => <th key={h} className={tableCls.th}>{h}</th>)}</tr></thead>
                <tbody>
                  {list.map((x) => (
                    <tr key={x.id} className={x.id === selected ? "bg-brand/5" : ""}>
                      <td className={`${tableCls.td} text-xs`}><a href={`/media?d=${x.id}`} className="text-brand">{formatJalali(x.confirmed_at ?? x.created_at, true)}</a></td>
                      <td className={tableCls.td}>{x.sender}</td>
                      <td className={tableCls.td}>{x.purpose === "approval" ? "ارسال برای تأیید" : AUD[x.audience?.type ?? ""] ?? "—"}{x.content_title && <div className="text-xs text-slate-500">{x.content_title}</div>}</td>
                      <td className={tableCls.td}>{toPersianDigits(x.files)}</td>
                      <td className={tableCls.td}>{Object.entries(x.counts).map(([k, n]) => <Badge key={k} tone={RS[k]?.[1] ?? "gray"}>{RS[k]?.[0] ?? k}: {toPersianDigits(n)}</Badge>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="گیرندگان">
            {recipients.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
              <ul className="space-y-2 text-sm">
                {recipients.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <span>{r.name}{r.error && <span className="block text-xs text-red-700">{r.error}</span>}</span>
                    <span className="flex items-center gap-2"><Badge tone={RS[r.status][1]}>{RS[r.status][0]}</Badge>
                      {r.status === "failed" && <ActionForm action={retryRecipientAction.bind(null, r.id)}><button className="text-xs text-brand">تکرار</button></ActionForm>}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="گروه‌های تلگرامی مجاز">
            <p className="mb-3 text-xs text-slate-500">ربات را به گروه اضافه کنید؛ گروه اینجا ظاهر می‌شود و تا فعال نکنید ارسالی به آن انجام نمی‌شود.</p>
            {groups.length === 0 ? <p className="text-sm text-slate-500">گروهی ثبت نشده است.</p> : (
              <ul className="space-y-2 text-sm">
                {groups.map((g) => (
                  <li key={g.id} className="flex items-center justify-between gap-2">
                    <span>{g.title ?? g.chat_id} <span className="text-xs text-slate-500">({g.bot_status})</span></span>
                    <ActionForm action={groupAction.bind(null, g.id, !g.is_active)}><button className={`text-xs ${g.is_active ? "text-accent" : "text-brand"}`}>{g.is_active ? "غیرفعال‌سازی" : "مجاز کردن"}</button></ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
