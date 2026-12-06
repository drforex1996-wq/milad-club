import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { FEATURES, isImplemented } from "@/lib/features/registry";
import { isUuid } from "@/lib/members/validation";
import { listAudit } from "@/lib/repo/audit";
import { enabledFeaturesFor, listFeatures } from "@/lib/repo/features";
import { listInvitations } from "@/lib/repo/invitations";
import { getMember } from "@/lib/repo/members";
import { formatJalali } from "@/lib/time";
import {
  deleteMemberAction, issueInviteAction, revokeInvitesAction, setPasswordAction,
  setStatusAction, unlinkAction, updateMemberAction,
} from "../actions";
import { MemberForm } from "../member-form";
import { loadMemberFormOptions } from "../options";
import { InvitePanel } from "./invite-panel";

const inviteState = { open: ["باز", "amber"], used: ["استفاده‌شده", "green"], expired: ["منقضی", "gray"], revoked: ["باطل‌شده", "gray"] } as const;

export default async function MemberPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const admin = await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const member = await getMember(db, id);
  if (!member) notFound();
  const sp = await searchParams;

  const [options, invitations, enabled, features, history] = await Promise.all([
    loadMemberFormOptions(db), listInvitations(db, id), enabledFeaturesFor(db, id), listFeatures(db),
    listAudit(db, { entityId: id, limit: 15 }),
  ]);
  const hasOpen = invitations.some((i) => i.state === "open");
  const isSelf = admin.userId === id;
  const featureNames = new Map(features.map((f) => [f.key, f.name_fa]));
  const memberFeatures = FEATURES.filter((f) => !f.core && enabled.includes(f.key));

  return (
    <>
      <PageHeader
        title={member.full_name}
        description={[member.job_title, member.role === "ADMIN" ? "ادمین" : "عضو تیم"].filter(Boolean).join(" · ")}
        actions={<>
          {member.status === "active" ? <Badge tone="green">فعال</Badge> : <Badge>غیرفعال</Badge>}
          <Link href="/members" className="text-sm text-slate-500 hover:underline">بازگشت به فهرست</Link>
        </>}
      />
      {sp.created && <div className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">عضو ذخیره شد. حالا لینک دعوت ربات را بسازید و برایش بفرستید.</div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="اطلاعات عضو">
            <MemberForm action={updateMemberAction.bind(null, id)} member={member} options={options} submitLabel="ذخیره تغییرات" />
          </Card>

          <Card title="تاریخچه تغییرات">
            {history.length === 0 ? <p className="text-sm text-slate-500">سابقه‌ای ثبت نشده است.</p> : (
              <ul className="space-y-2 text-sm">
                {history.map((h) => (
                  <li key={h.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
                    <span><code className="ltr text-xs">{h.action}</code> {h.actor_name && <span className="text-slate-500">· {h.actor_name}</span>}{h.reason && <span className="text-slate-500"> · {h.reason}</span>}</span>
                    <span className="text-xs text-slate-500">{formatJalali(h.created_at, true)}</span>
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/audit?entity=${id}`} className="mt-3 inline-block text-sm text-brand hover:underline">مشاهده جزئیات کامل</Link>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="ربات تلگرام">
            {member.telegram_user_id ? (
              <div className="space-y-3 text-sm">
                <p>متصل {member.telegram_username && <span className="ltr">@{member.telegram_username}</span>}</p>
                <p className="text-slate-500">شناسه تلگرام: <span className="ltr">{member.telegram_user_id}</span></p>
                <p className="text-slate-500">از {formatJalali(member.telegram_linked_at, true)}</p>
                {member.telegram_blocked && <p><Badge tone="red">ربات را مسدود کرده است</Badge></p>}
                <ActionForm action={unlinkAction.bind(null, id)} className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800"
                  confirm="اتصال تلگرام این عضو قطع شود؟">
                  <TextField name="reason" label="دلیل قطع اتصال" required />
                  <SubmitButton variant="secondary">قطع اتصال</SubmitButton>
                </ActionForm>
              </div>
            ) : member.status === "active" ? (
              <>
                <p className="mb-3 text-sm text-slate-500">
                  عضو هنوز به ربات متصل نشده است. لینک دعوت را بسازید و فقط برای خود او بفرستید.
                  شناسایی با شناسه عددی تلگرام انجام می‌شود، نه نام کاربری.
                </p>
                <InvitePanel issue={issueInviteAction.bind(null, id)} revoke={revokeInvitesAction.bind(null, id)} hasOpen={hasOpen} />
              </>
            ) : (
              <p className="text-sm text-slate-500">برای اتصال، ابتدا عضو را فعال کنید.</p>
            )}
            {invitations.length > 0 && (
              <ul className="mt-4 space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800">
                {invitations.map((i) => (
                  <li key={i.id} className="flex justify-between gap-2">
                    <span>{formatJalali(i.created_at, true)}</span>
                    <Badge tone={inviteState[i.state][1]}>{inviteState[i.state][0]}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="قابلیت‌های فعال برای این عضو">
            {memberFeatures.length === 0 ? <p className="text-sm text-slate-500">—</p> : (
              <ul className="flex flex-wrap gap-1.5">
                {memberFeatures.map((f) => (
                  <li key={f.key}><Badge tone={isImplemented(f.key) ? "blue" : "gray"}>{featureNames.get(f.key) ?? f.key}</Badge></li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">موارد خاکستری در فازهای بعد راه‌اندازی می‌شوند. تنظیم برای فرد یا عنوان شغلی از <Link href="/features" className="text-brand hover:underline">مرکز مدیریت قابلیت‌ها</Link>.</p>
          </Card>

          {member.role === "ADMIN" && member.email && (
            <Card title="رمز عبور پنل">
              <p className="mb-3 text-sm text-slate-500">{member.has_password ? "رمز عبور تنظیم شده است." : "هنوز رمز عبوری تنظیم نشده و این ادمین نمی‌تواند وارد پنل شود."}</p>
              <ActionForm action={setPasswordAction.bind(null, id)} className="space-y-3">
                <TextField name="password" label="رمز عبور جدید" type="password" dir="ltr" autoComplete="new-password" />
                <TextField name="password_confirm" label="تکرار رمز عبور" type="password" dir="ltr" autoComplete="new-password" />
                <SubmitButton variant="secondary">تنظیم رمز عبور</SubmitButton>
              </ActionForm>
            </Card>
          )}

          {!isSelf && (
            <Card title="وضعیت همکاری">
              {member.status === "active" ? (
                <ActionForm action={setStatusAction.bind(null, id, "inactive")} className="space-y-3"
                  confirm="عضو غیرفعال شود؟ پیام‌ها و دسترسی‌های آینده او متوقف می‌شود.">
                  <p className="text-sm text-slate-500">با غیرفعال‌سازی، پیام‌ها و دسترسی‌های آینده متوقف و سوابق حفظ می‌شود.</p>
                  <TextField name="reason" label="دلیل" />
                  <SubmitButton variant="secondary">غیرفعال‌سازی</SubmitButton>
                </ActionForm>
              ) : (
                <ActionForm action={setStatusAction.bind(null, id, "active")} className="space-y-3">
                  <TextField name="reason" label="دلیل" />
                  <SubmitButton>فعال‌سازی دوباره</SubmitButton>
                </ActionForm>
              )}
              <ActionForm action={deleteMemberAction.bind(null, id)} className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800"
                confirm="این عضو حذف شود؟ سوابق او حفظ می‌شود اما از فهرست‌ها حذف می‌شود و دسترسی‌اش قطع می‌شود.">
                <TextField name="reason" label="دلیل حذف" required />
                <SubmitButton variant="danger">حذف عضو</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
