/**
 * Idea bank (spec 27): members submit ideas from the bot; admins review,
 * ask for clarification, archive, or convert them into a task, a content
 * calendar item, or link them to a campaign.
 */
import type { ContentInput, TaskInput } from "../calendar/validation";
import type { Db } from "../db-types";
import { env } from "../env";
import { DomainError } from "../errors";
import { escapeHtml as esc } from "../telegram/texts";
import { packId } from "../telegram/ids";
import { writeAudit } from "./audit";
import { createContent } from "./content";
import { enqueueText } from "./notifications";
import { createTask } from "./tasks";

export type IdeaStatus = "draft" | "new" | "needs_info" | "approved" | "rejected" | "archived" | "converted";
export const IDEA_STATUSES: { value: IdeaStatus; label: string; emoji: string }[] = [
  { value: "new", label: "جدید", emoji: "🆕" },
  { value: "needs_info", label: "نیازمند توضیح", emoji: "❓" },
  { value: "approved", label: "تأییدشده", emoji: "✅" },
  { value: "rejected", label: "ردشده", emoji: "❌" },
  { value: "archived", label: "بایگانی", emoji: "🗄" },
  { value: "converted", label: "تبدیل‌شده", emoji: "🔁" },
];
export const ideaStatusLabel = (s: string) => IDEA_STATUSES.find((x) => x.value === s)?.label ?? s;

export interface IdeaRow {
  id: string;
  title: string;
  description: string | null;
  platform_id: string | null;
  platform: string | null;
  content_type_id: string | null;
  content_type: string | null;
  link: string | null;
  media_file_id: string | null;
  media_type: string | null;
  submitted_by: string;
  submitter: string;
  status: IdeaStatus;
  admin_note: string | null;
  clarification: string | null;
  campaign_id: string | null;
  campaign: string | null;
  task_id: string | null;
  content_id: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  created_at: string;
}

const SELECT = `
  select i.id, i.title, i.description, i.platform_id, p.name as platform, i.content_type_id, ct.name as content_type, i.link,
         i.media_file_id, i.media_type, i.submitted_by, u.full_name as submitter, i.status, i.admin_note, i.clarification,
         i.campaign_id, cp.name as campaign, i.task_id, i.content_id, d.full_name as decided_by_name, i.decided_at, i.created_at
    from ideas i
    join users u on u.id = i.submitted_by
    left join platforms p on p.id = i.platform_id
    left join content_types ct on ct.id = i.content_type_id
    left join campaigns cp on cp.id = i.campaign_id
    left join users d on d.id = i.decided_by`;

// ------------------------------------------------------------------ bot side
/** Starts a new idea. An unfinished draft from the same member is discarded. */
export async function startIdea(db: Db, userId: string, title: string): Promise<string> {
  const t = title.trim();
  if (t.length < 2 || t.length > 200) throw new DomainError("عنوان ایده باید بین ۲ تا ۲۰۰ نویسه باشد.");
  await db.query(`delete from ideas where submitted_by = $1 and status = 'draft'`, [userId]);
  const [{ id }] = await db.query<{ id: string }>(`insert into ideas (title, submitted_by) values ($1, $2) returning id`, [t, userId]);
  return id;
}

/** The member's own unfinished draft. */
export async function ownDraftIdea(db: Db, id: string, userId: string): Promise<IdeaRow> {
  const [r] = await db.query<IdeaRow>(`${SELECT} where i.id = $1 and i.submitted_by = $2 and i.status = 'draft'`, [id, userId]);
  if (!r) throw new DomainError("این ایده دیگر قابل ویرایش نیست.");
  return r;
}

export async function setIdeaFields(
  db: Db, id: string, userId: string,
  patch: { description?: string | null; platformId?: string | null; contentTypeId?: string | null; link?: string | null; media?: { fileId: string; type: string } | null },
): Promise<void> {
  await ownDraftIdea(db, id, userId);
  if (patch.link != null && !/^https?:\/\/\S+$/.test(patch.link)) throw new DomainError("لینک باید با http:// یا https:// شروع شود.");
  if (patch.platformId) {
    const ok = await db.query(`select 1 from platforms where id = $1 and is_active`, [patch.platformId]);
    if (!ok.length) throw new DomainError("پلتفرم معتبر نیست.");
  }
  if (patch.contentTypeId) {
    const ok = await db.query(`select 1 from content_types where id = $1`, [patch.contentTypeId]);
    if (!ok.length) throw new DomainError("نوع محتوا معتبر نیست.");
  }
  const sets: string[] = [];
  const params: unknown[] = [id];
  const add = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };
  if (patch.description !== undefined) add("description", patch.description?.slice(0, 4000) ?? null);
  if (patch.platformId !== undefined) add("platform_id", patch.platformId);
  if (patch.contentTypeId !== undefined) add("content_type_id", patch.contentTypeId);
  if (patch.link !== undefined) add("link", patch.link?.slice(0, 1000) ?? null);
  if (patch.media !== undefined) { add("media_file_id", patch.media?.fileId ?? null); add("media_type", patch.media?.type ?? null); }
  if (sets.length) await db.query(`update ideas set ${sets.join(", ")} where id = $1`, params);
}

export async function cancelIdea(db: Db, id: string, userId: string): Promise<void> {
  await db.query(`delete from ideas where id = $1 and submitted_by = $2 and status = 'draft'`, [id, userId]);
}

/** Admins who see the idea bank (organisation-level feature on, per-user effective). */
async function ideaAdmins(db: Db): Promise<string[]> {
  const rows = await db.query<{ id: string }>(
    `select u.id from users u join telegram_accounts ta on ta.user_id = u.id
      where u.role = 'ADMIN' and u.status = 'active' and u.deleted_at is null and feature_enabled_for('idea_bank', u.id)`);
  return rows.map((r) => r.id);
}

function panelButton(id: string) {
  const url = env.appUrl;
  return url ? { inline_keyboard: [[{ text: "مشاهده در پنل", url: `${url}/ideas/${id}` }]] } : undefined;
}

export async function submitIdea(db: Db, id: string, userId: string): Promise<IdeaRow> {
  const idea = await ownDraftIdea(db, id, userId);
  await db.query(`update ideas set status = 'new', created_at = now() where id = $1`, [id]);
  await writeAudit(db, { actorUserId: userId, actorType: "member", action: "idea.submit", entityType: "idea", entityId: id, next: { title: idea.title } });
  for (const admin of await ideaAdmins(db)) {
    if (admin === userId) continue;
    await enqueueText(db, admin, `💡 <b>ایده جدید</b>\n${esc(idea.title)}\nاز: ${esc(idea.submitter)}`, `idea:new:${id}:${admin}`,
      { featureKey: "idea_bank", buttons: panelButton(id) });
  }
  return idea;
}

export async function myIdeas(db: Db, userId: string, limit = 10): Promise<IdeaRow[]> {
  return db.query<IdeaRow>(`${SELECT} where i.submitted_by = $1 and i.status <> 'draft' order by i.created_at desc limit $2`, [userId, limit]);
}

/** The submitter answers a clarification request; the idea goes back to review. */
export async function answerClarification(db: Db, id: string, userId: string, text: string): Promise<void> {
  const t = text.trim();
  if (t.length < 2) throw new DomainError("پاسخ را بنویسید.");
  const rows = await db.query<{ title: string }>(
    `update ideas set clarification = concat_ws(E'\\n—\\n', clarification, $3::text), status = 'new'
      where id = $1 and submitted_by = $2 and status = 'needs_info' returning title`, [id, userId, t.slice(0, 2000)]);
  if (!rows.length) throw new DomainError("این ایده منتظر توضیح نیست.");
  await writeAudit(db, { actorUserId: userId, actorType: "member", action: "idea.clarify", entityType: "idea", entityId: id });
  for (const admin of await ideaAdmins(db)) {
    await enqueueText(db, admin, `💬 توضیح تکمیلی برای ایده «${esc(rows[0].title)}» ثبت شد.`, `idea:clarified:${id}:${admin}:${Date.now()}`,
      { featureKey: "idea_bank", buttons: panelButton(id) });
  }
}

// ---------------------------------------------------------------- admin side
export interface IdeaFilters { status?: IdeaStatus; q?: string; userId?: string }

export async function listIdeas(db: Db, f: IdeaFilters = {}): Promise<IdeaRow[]> {
  const where = [`i.status <> 'draft'`];
  const params: unknown[] = [];
  if (f.status) { params.push(f.status); where.push(`i.status = $${params.length}`); }
  if (f.userId) { params.push(f.userId); where.push(`i.submitted_by = $${params.length}`); }
  if (f.q) { params.push(`%${f.q.replace(/[\\%_]/g, (c) => "\\" + c)}%`); where.push(`(i.title ilike $${params.length} or i.description ilike $${params.length})`); }
  return db.query<IdeaRow>(`${SELECT} where ${where.join(" and ")} order by i.created_at desc limit 200`, params);
}

export async function getIdea(db: Db, id: string): Promise<IdeaRow | null> {
  const [r] = await db.query<IdeaRow>(`${SELECT} where i.id = $1 and i.status <> 'draft'`, [id]);
  return r ?? null;
}

export type IdeaDecision = "approve" | "reject" | "needs_info" | "archive";
const DECISION_STATUS: Record<IdeaDecision, IdeaStatus> = { approve: "approved", reject: "rejected", needs_info: "needs_info", archive: "archived" };
const DECISION_TEXT: Record<IdeaDecision, string> = {
  approve: "✅ ایده شما تأیید شد",
  reject: "❌ ایده شما فعلاً تأیید نشد",
  needs_info: "❓ برای ایده شما توضیح بیشتری لازم است",
  archive: "🗄 ایده شما بایگانی شد",
};

export async function decideIdea(db: Db, id: string, decision: IdeaDecision, note: string | null, actorId: string): Promise<void> {
  const idea = await getIdea(db, id);
  if (!idea) throw new DomainError("ایده پیدا نشد.");
  if (idea.status === "converted") throw new DomainError("این ایده قبلاً تبدیل شده است.");
  if (decision === "needs_info" && !note?.trim()) throw new DomainError("بنویسید چه توضیحی لازم است.");
  const status = DECISION_STATUS[decision];
  await db.query(`update ideas set status = $2, admin_note = $3, decided_by = $4, decided_at = now() where id = $1`, [id, status, note?.trim().slice(0, 2000) || null, actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: `idea.${decision}`, entityType: "idea", entityId: id, previous: { status: idea.status }, next: { status, note } });
  const text = `${DECISION_TEXT[decision]}\n«${esc(idea.title)}»${note?.trim() ? `\n\nیادداشت مدیر: ${esc(note.trim())}` : ""}`;
  await enqueueText(db, idea.submitted_by, text, `idea:${decision}:${id}:${Date.now()}`, {
    featureKey: "idea_bank", createdBy: actorId,
    buttons: decision === "needs_info" ? { inline_keyboard: [[{ text: "✍️ پاسخ و توضیح", callback_data: `ir:${packId(id)}` }]] } : undefined,
  });
}

export async function linkIdeaCampaign(db: Db, id: string, campaignId: string | null, actorId: string): Promise<void> {
  if (campaignId) {
    const ok = await db.query(`select 1 from campaigns where id = $1 and deleted_at is null`, [campaignId]);
    if (!ok.length) throw new DomainError("کمپین پیدا نشد.");
  }
  const rows = await db.query(`update ideas set campaign_id = $2 where id = $1 and status <> 'draft' returning id`, [id, campaignId]);
  if (!rows.length) throw new DomainError("ایده پیدا نشد.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "idea.link_campaign", entityType: "idea", entityId: id, next: { campaign_id: campaignId } });
}

async function markConverted(db: Db, id: string, actorId: string, col: "task_id" | "content_id", target: string) {
  const idea = await getIdea(db, id);
  await db.query(`update ideas set status = 'converted', ${col} = $2, decided_by = $3, decided_at = now() where id = $1`, [id, target, actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: col === "task_id" ? "idea.to_task" : "idea.to_calendar", entityType: "idea", entityId: id, next: { [col]: target } });
  if (idea) {
    await enqueueText(db, idea.submitted_by, `🔁 ایده شما «${esc(idea.title)}» ${col === "task_id" ? "به وظیفه تبدیل شد" : "وارد تقویم محتوایی شد"}.`,
      `idea:converted:${id}`, { featureKey: "idea_bank", createdBy: actorId });
  }
}

async function convertible(db: Db, id: string): Promise<IdeaRow> {
  const idea = await getIdea(db, id);
  if (!idea) throw new DomainError("ایده پیدا نشد.");
  if (idea.status === "converted") throw new DomainError("این ایده قبلاً تبدیل شده است.");
  return idea;
}

export async function convertIdeaToTask(db: Db, id: string, input: TaskInput, actorId: string): Promise<string> {
  const idea = await convertible(db, id);
  const taskId = await createTask(db, { ...input, campaignId: input.campaignId ?? idea.campaign_id }, actorId);
  await markConverted(db, id, actorId, "task_id", taskId);
  return taskId;
}

export async function convertIdeaToContent(db: Db, id: string, input: ContentInput, actorId: string): Promise<string> {
  const idea = await convertible(db, id);
  const contentId = await createContent(db, { ...input, campaignId: input.campaignId ?? idea.campaign_id }, actorId);
  await markConverted(db, id, actorId, "content_id", contentId);
  return contentId;
}

export async function ideaCounts(db: Db): Promise<Record<string, number>> {
  const rows = await db.query<{ status: string; n: number }>(`select status, count(*)::int as n from ideas where status <> 'draft' group by status`);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}
