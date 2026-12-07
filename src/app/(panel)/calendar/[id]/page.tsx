import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { moduleOn } from "@/lib/auth/guard";
import { versionsOf } from "@/lib/repo/approval";
import { memberOptions } from "@/lib/repo/members";
import { contributorsOf, listCriteria, scoresOf } from "@/lib/repo/quality";
import { contributorsAction, scoreAction } from "../../approvals/actions";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { listAudit } from "@/lib/repo/audit";
import { getContent, listStages, operationalStages, workflowSteps } from "@/lib/repo/content";
import { pubLabel, PUB_REASONS, PUB_STATUSES } from "@/lib/repo/publication";
import { listTasks } from "@/lib/repo/tasks";
import { formatJalali } from "@/lib/time";
import { cancelContentAction, changeStageAction, completeStageAction, deleteContentAction, recordPublicationAction, updateContentAction } from "../actions";
import { ContentForm } from "../content-form";
import { loadContentOptions } from "../options";

export default async function ContentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const content = await getContent(db, id);
  if (!content) notFound();
  const sp = await searchParams;
  const [options, steps, stages, opStages, tasks, history] = await Promise.all([
    loadContentOptions(db), workflowSteps(db, id), listStages(db), operationalStages(db), listTasks(db, { contentId: id }), listAudit(db, { entityId: id, limit: 20 }),
  ]);
  const current = opStages.find((s) => s.key === content.stage);
  const [approvalOn, scoringOn] = await Promise.all([moduleOn("content_approval"), moduleOn("quality_scoring")]);
  const [versions, scores, criteria, contributors, people] = await Promise.all([
    versionsOf(db, id), scoringOn ? scoresOf(db, id) : Promise.resolve([]), scoringOn ? listCriteria(db, true) : Promise.resolve([]),
    contributorsOf(db, id), memberOptions(db),
  ]);
  const DEC: Record<string, string> = { approved: "✅ تأیید", changes_requested: "✏️ درخواست اصلاح", rejected: "❌ رد", comment: "💬 نظر" };
  const stepTone = (s: string) => (s === "done" ? "green" : s === "in_progress" ? "blue" : s === "skipped" ? "gray" : "gray") as "green" | "blue" | "gray";

  return (
    <>
      <PageHeader title={content.title}
        description={`${formatJalali(`${content.publish_date}T12:00:00Z`)}${content.publish_time ? ` · ساعت ${content.publish_time}` : ""} · مرحله: ${content.stage_name}`}
        actions={<>{content.status === "cancelled" ? <Badge>لغوشده</Badge> : content.status === "done" ? <Badge tone="green">منتشرشده</Badge> : <Badge tone="amber">در جریان</Badge>}
          <Link href="/calendar" className="text-sm text-slate-500 hover:underline">بازگشت به تقویم</Link></>} />
      {sp.created && <div className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">محتوا ذخیره شد.</div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="اطلاعات محتوا">
            <ContentForm action={updateContentAction.bind(null, id)} content={content} options={options} submitLabel="ذخیره تغییرات" />
          </Card>
          <Card title="تاریخچه">
            <ul className="space-y-1.5 text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex justify-between gap-2 border-b border-slate-100 pb-1.5 dark:border-slate-800">
                  <span><code className="ltr text-xs">{h.action}</code> {h.actor_name && <span className="text-slate-500">· {h.actor_name}</span>}{h.reason && <span className="text-slate-500"> · {h.reason}</span>}</span>
                  <span className="text-xs text-slate-500">{formatJalali(h.created_at, true)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="گردش کار">
            <ol className="space-y-2 text-sm">
              {steps.map((s) => (
                <li key={s.stage_key} className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 ${s.stage_key === content.stage ? "bg-brand/10" : ""}`}>
                  <span>{s.stage_name}{!opStages.some((o) => o.key === s.stage_key) && <span className="text-xs text-slate-400"> (رد می‌شود)</span>}
                    <span className="block text-xs text-slate-500">{s.assignee ?? "بدون مسئول"}{s.completed_at ? ` · ${formatJalali(s.completed_at, true)}` : ""}</span></span>
                  <Badge tone={stepTone(s.status)}>{s.status === "done" ? "انجام شد" : s.status === "in_progress" || s.stage_key === content.stage ? "جاری" : "در انتظار"}</Badge>
                </li>
              ))}
            </ol>
            {content.status === "active" && current && !current.is_publication && !current.is_approval && (
              <ActionForm action={completeStageAction.bind(null, id)} className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <TextField name="note" label="توضیح" />
                <TextField name="output_url" label="لینک خروجی" dir="ltr" />
                <SubmitButton>تکمیل مرحله «{current.name}»</SubmitButton>
              </ActionForm>
            )}
            <ActionForm action={changeStageAction.bind(null, id)} className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <SelectField name="stage" label="تغییر مستقیم مرحله" defaultValue={content.stage} options={stages.map((s) => ({ value: s.key, label: s.name }))} />
              <TextField name="reason" label="دلیل" />
              <SubmitButton variant="secondary">تغییر مرحله</SubmitButton>
            </ActionForm>
          </Card>

          <Card title="وضعیت انتشار">
            {content.platforms.length === 0 ? <p className="text-sm text-slate-500">پلتفرمی انتخاب نشده است.</p> : (
              <div className="space-y-4">
                {content.platforms.map((p) => (
                  <div key={p.id} className="rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                    <div className="mb-2 flex justify-between text-sm">
                      <span className="font-medium">{p.name}</span>
                      <Badge tone={p.status === "published" || p.status === "published_late" ? "green" : p.status ? "red" : "gray"}>{pubLabel(p.status)}</Badge>
                    </div>
                    {p.post_url && <a href={p.post_url} target="_blank" rel="noreferrer" className="ltr mb-2 block truncate text-xs text-brand">{p.post_url}</a>}
                    <ActionForm action={recordPublicationAction.bind(null, id, p.id)} className="space-y-2">
                      <SelectField name="status" label="وضعیت" defaultValue={p.status ?? ""} emptyLabel="— انتخاب —" options={PUB_STATUSES.map((s) => ({ value: s.value, label: `${s.emoji} ${s.label}` }))} />
                      <SelectField name="reason" label="دلیل (اگر منتشر نشد)" emptyLabel="—" options={PUB_REASONS} />
                      <TextField name="post_url" label="لینک پست" dir="ltr" />
                      <SubmitButton variant="secondary">ثبت</SubmitButton>
                    </ActionForm>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {(approvalOn || versions.length > 0) && (
            <Card title="نسخه‌ها و تأیید" actions={<Badge tone={content.approval_status === "approved" ? "green" : content.approval_status === "pending" ? "amber" : "gray"}>{{ not_required: "بدون نیاز", pending: "منتظر تأیید", approved: "تأییدشده", changes_requested: "نیازمند اصلاح", rejected: "ردشده" }[content.approval_status] ?? content.approval_status}</Badge>}>
              {versions.length === 0 ? <p className="text-sm text-slate-500">تولیدکننده نسخه را از منوی «📤 ارسال محتوا» در ربات برای تأیید می‌فرستد.</p> : (
                <ul className="space-y-3 text-sm">
                  {versions.map((v) => (
                    <li key={v.id} className="border-b border-slate-100 pb-2 dark:border-slate-800">
                      <div className="flex justify-between"><span className="font-medium">نسخه {v.version_no} — {v.submitter}</span><span className="text-xs text-slate-500">{formatJalali(v.created_at, true)}</span></div>
                      <div className="text-xs text-slate-500">{v.media_count} فایل{v.note && ` · ${v.note}`}</div>
                      {v.decisions.map((d, i) => <div key={i} className="text-xs">{DEC[d.decision]} — {d.by}{d.comment && `: ${d.comment}`}</div>)}
                    </li>
                  ))}
                </ul>
              )}
              {content.approval_status === "pending" && <Link href="/approvals" className="mt-2 inline-block text-sm text-brand">بررسی در صفحه تأیید محتوا</Link>}
            </Card>
          )}

          {scoringOn && (
            <Card title="امتیاز کیفیت">
              {scores.length > 0 && (
                <ul className="mb-3 space-y-1 text-sm">{scores.map((s) => <li key={s.id}>⭐ {s.score.toLocaleString("fa-IR")} — {s.evaluator}{s.version_no ? ` (نسخه ${s.version_no})` : ""}{s.comment && <span className="text-xs text-slate-500"> · {s.comment}</span>}</li>)}</ul>
              )}
              <ActionForm action={scoreAction.bind(null, id, versions[0]?.id ?? null)} className="space-y-2">
                <TextField name="overall" label="امتیاز کلی (۱ تا ۱۰)" dir="ltr" />
                <details><summary className="cursor-pointer text-xs text-brand">امتیاز چندمعیاره</summary>
                  <div className="mt-2 grid grid-cols-2 gap-2">{criteria.map((c) => <TextField key={c.key} name={`c_${c.key}`} label={`${c.name} (وزن ${c.weight})`} dir="ltr" />)}</div>
                </details>
                <TextField name="comment" label="توضیح" />
                <SubmitButton variant="secondary">ثبت امتیاز{versions[0] ? ` برای نسخه ${versions[0].version_no}` : ""}</SubmitButton>
              </ActionForm>
            </Card>
          )}

          <Card title="سهم مشارکت">
            <ActionForm action={contributorsAction.bind(null, id)} className="space-y-2">
              {[...contributors, { user_id: "", name: "", role: "other", share_percent: 0, explicit: false }].map((c, i) => (
                <div key={i} className="grid grid-cols-[2fr_1fr_1fr] gap-2">
                  <select name="user_id" defaultValue={c.user_id} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900" aria-label="عضو">
                    <option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                  </select>
                  <select name="role" defaultValue={c.role} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900" aria-label="نقش">
                    {[["producer", "تولید"], ["designer", "طراحی"], ["editor", "تدوین"], ["publisher", "انتشار"], ["other", "سایر"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <input name="share" defaultValue={c.share_percent || ""} placeholder="٪" dir="ltr" className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900" aria-label="سهم" />
                </div>
              ))}
              <p className="text-xs text-slate-500">{contributors.some((c) => c.explicit) ? "سهم‌ها به‌صورت دستی تعیین شده‌اند." : "پیش‌فرض: سهم برابر برای مسئولان تولید، طراحی و تدوین."} مجموع باید ۱۰۰ باشد.</p>
              <SubmitButton variant="secondary">ذخیره سهم‌ها</SubmitButton>
            </ActionForm>
          </Card>

          <Card title="وظایف مرتبط" actions={<Link href={`/tasks/new?content=${id}`} className="text-sm text-brand hover:underline">+ وظیفه</Link>}>
            {tasks.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
              <ul className="space-y-1 text-sm">{tasks.map((t) => <li key={t.id}><Link href={`/tasks/${t.id}`} className="hover:text-brand">{t.title}</Link> <span className="text-xs text-slate-500">· {t.assignee ?? "—"}</span></li>)}</ul>
            )}
          </Card>

          <Card title="لغو یا حذف">
            <ActionForm action={cancelContentAction.bind(null, id, content.status !== "cancelled")} className="space-y-2">
              <TextField name="reason" label="دلیل" />
              <SubmitButton variant="secondary">{content.status === "cancelled" ? "فعال‌سازی دوباره" : "لغو محتوا"}</SubmitButton>
            </ActionForm>
            <ActionForm action={deleteContentAction.bind(null, id)} className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800" confirm="این محتوا حذف شود؟ سوابق آن حفظ می‌شود.">
              <TextField name="reason" label="دلیل حذف" required />
              <SubmitButton variant="danger">حذف</SubmitButton>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
