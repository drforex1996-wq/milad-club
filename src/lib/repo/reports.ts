import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { answerKey, describeAnswer, firstQuestion, nextQuestion, validateRules, type Question, type QuestionType } from "../reports/engine";
import { writeAudit } from "./audit";
import { enqueueText } from "./notifications";
import { reportBlocker } from "./tasks";

export interface TemplateRow {
  id: string; key: string | null; title: string; description: string | null; kind: "checkout" | "midday" | "custom";
  feature_key: string; job_title_ids: string[]; user_ids: string[]; days: number[] | null; send_time: string | null;
  reminder_count: number; reminder_interval_minutes: number; destination: "admins" | "manager" | "both"; is_active: boolean;
  question_count: number;
}

export async function listTemplates(db: Db): Promise<TemplateRow[]> {
  return db.query<TemplateRow>(
    `select t.id, t.key, t.title, t.description, t.kind, t.feature_key, t.job_title_ids::text[] as job_title_ids, t.user_ids::text[] as user_ids,
            t.days, to_char(t.send_time, 'HH24:MI') as send_time, t.reminder_count, t.reminder_interval_minutes, t.destination, t.is_active,
            (select count(*)::int from report_questions q where q.template_id = t.id) as question_count
       from report_templates t where t.deleted_at is null order by t.kind, t.title`);
}

export async function getTemplate(db: Db, id: string): Promise<TemplateRow | null> {
  return (await listTemplates(db)).find((t) => t.id === id) ?? null;
}

export async function getQuestions(db: Db, templateId: string): Promise<Question[]> {
  return db.query<Question>(
    `select id, key, sort_order, text, type, required, options, rules, allow_other from report_questions where template_id = $1 order by sort_order`, [templateId]);
}

export interface TemplateInput {
  title: string; description: string | null; jobTitleIds: string[]; userIds: string[]; days: number[] | null; sendTime: string | null;
  reminderCount: number; reminderIntervalMinutes: number; destination: "admins" | "manager" | "both"; isActive: boolean;
}

export async function saveTemplate(db: Db, id: string | null, i: TemplateInput, actorId: string): Promise<string> {
  const params = [i.title, i.description, `{${i.jobTitleIds.join(",")}}`, `{${i.userIds.join(",")}}`, i.days ? `{${i.days.join(",")}}` : null,
    i.sendTime, i.reminderCount, i.reminderIntervalMinutes, i.destination, i.isActive];
  if (id) {
    const rows = await db.query(
      `update report_templates set title = $2, description = $3, job_title_ids = $4::uuid[], user_ids = $5::uuid[], days = $6::smallint[],
              send_time = $7::time, reminder_count = $8, reminder_interval_minutes = $9, destination = $10, is_active = $11
        where id = $1 and deleted_at is null returning id`, [id, ...params]);
    if (!rows.length) throw new DomainError("فرم پیدا نشد.");
    await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "report_template.update", entityType: "report_template", entityId: id, next: i });
    return id;
  }
  const [{ id: newId }] = await db.query<{ id: string }>(
    `insert into report_templates (title, description, job_title_ids, user_ids, days, send_time, reminder_count, reminder_interval_minutes, destination, is_active, kind, feature_key, created_by)
     values ($1, $2, $3::uuid[], $4::uuid[], $5::smallint[], $6::time, $7, $8, $9, $10, 'custom', 'interactive_reporting', $11) returning id`, [...params, actorId]);
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "report_template.create", entityType: "report_template", entityId: newId, next: i });
  return newId;
}

export async function deleteTemplate(db: Db, id: string, actorId: string): Promise<void> {
  const rows = await db.query(`update report_templates set deleted_at = now(), is_active = false where id = $1 and kind = 'custom' and deleted_at is null returning id`, [id]);
  if (!rows.length) throw new DomainError("فرم‌های پیش‌فرض قابل حذف نیستند؛ می‌توانید آن‌ها را غیرفعال کنید.");
  await writeAudit(db, { actorUserId: actorId, actorType: "admin", action: "report_template.delete", entityType: "report_template", entityId: id });
}

export interface QuestionInput {
  key: string; text: string; type: QuestionType; required: boolean; options: { value: string; label: string }[];
  rules: { when: string; goto: string }[]; allowOther: boolean;
}

/** Replaces the question list of a template in one go (order = array order). */
export async function saveQuestions(db: Db, templateId: string, questions: QuestionInput[], actorId: string): Promise<void> {
  const keys = questions.map((q) => q.key);
  if (new Set(keys).size !== keys.length) throw new DomainError("کلید سؤال‌ها باید یکتا باشد.");
  if (!questions.length) throw new DomainError("دست‌کم یک سؤال لازم است.");
  const asQuestions: Question[] = questions.map((q, i) => ({ id: q.key, key: q.key, sort_order: i + 1, text: q.text, type: q.type, required: q.required, options: q.options, rules: q.rules, allow_other: q.allowOther }));
  const problem = validateRules(asQuestions);
  if (problem) throw new DomainError(problem);
  for (const q of questions) {
    if ((q.type === "single" || q.type === "multi") && q.options.length < 2) throw new DomainError(`سؤال «${q.text}» دست‌کم دو گزینه لازم دارد.`);
  }
  await db.tx(async (tx) => {
    const [t] = await tx.query(`select 1 from report_templates where id = $1 and deleted_at is null`, [templateId]);
    if (!t) throw new DomainError("فرم پیدا نشد.");
    const existing = await tx.query<{ id: string; key: string }>(`select id, key from report_questions where template_id = $1`, [templateId]);
    // Keep ids of existing keys so past answers stay linked; temporarily move sort orders out of the way.
    await tx.query(`update report_questions set sort_order = sort_order + 10000 where template_id = $1`, [templateId]);
    for (const [i, q] of questions.entries()) {
      const params = [templateId, q.key, i + 1, q.text, q.type, q.required, JSON.stringify(q.options), JSON.stringify(q.rules), q.allowOther];
      if (existing.some((e) => e.key === q.key)) {
        await tx.query(
          `update report_questions set sort_order = $3, text = $4, type = $5, required = $6, options = $7::jsonb, rules = $8::jsonb, allow_other = $9
            where template_id = $1 and key = $2`, params);
      } else {
        await tx.query(
          `insert into report_questions (template_id, key, sort_order, text, type, required, options, rules, allow_other)
           values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`, params);
      }
    }
    const removed = existing.filter((e) => !keys.includes(e.key));
    for (const r of removed) {
      const used = await tx.query(`select 1 from report_responses where question_id = $1 limit 1`, [r.id]);
      if (used.length) throw new DomainError(`سؤال «${r.key}» پاسخ ثبت‌شده دارد و قابل حذف نیست؛ آن را اختیاری کنید یا با قانون شرطی رد کنید.`);
      await tx.query(`delete from report_questions where id = $1`, [r.id]);
    }
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "report_template.questions", entityType: "report_template", entityId: templateId, next: questions });
  });
}

// ---------------------------------------------------------------- sessions
export interface ReportSession {
  id: string; template_id: string; user_id: string; report_date: string; status: "pending" | "in_progress" | "submitted" | "expired";
  current_question_key: string | null; title: string; kind: string; description: string | null;
}

export async function ensureReport(db: Db, templateId: string, userId: string, date: string, now = new Date()): Promise<ReportSession> {
  await db.query(
    `insert into daily_reports (template_id, user_id, report_date, created_at) values ($1, $2, $3::date, $4::timestamptz)
     on conflict (template_id, user_id, report_date) do nothing`,
    [templateId, userId, date, now.toISOString()]);
  const [r] = await db.query<ReportSession>(
    `select d.id, d.template_id, d.user_id, d.report_date::text as report_date, d.status, d.current_question_key, t.title, t.kind, t.description
       from daily_reports d join report_templates t on t.id = d.template_id
      where d.template_id = $1 and d.user_id = $2 and d.report_date = $3::date`, [templateId, userId, date]);
  return r;
}

export async function getReport(db: Db, id: string): Promise<ReportSession | null> {
  const [r] = await db.query<ReportSession>(
    `select d.id, d.template_id, d.user_id, d.report_date::text as report_date, d.status, d.current_question_key, t.title, t.kind, t.description
       from daily_reports d join report_templates t on t.id = d.template_id where d.id = $1`, [id]);
  return r ?? null;
}

/** Reports a member can fill today (pending / in progress), newest first. */
export async function openReportsFor(db: Db, userId: string, date: string): Promise<ReportSession[]> {
  return db.query<ReportSession>(
    `select d.id, d.template_id, d.user_id, d.report_date::text as report_date, d.status, d.current_question_key, t.title, t.kind, t.description
       from daily_reports d join report_templates t on t.id = d.template_id
      where d.user_id = $1 and d.status in ('pending', 'in_progress') and d.report_date between $2::date - 1 and $2::date
        and t.is_active and t.deleted_at is null and feature_enabled_for(t.feature_key, $1)
      order by d.report_date desc, t.kind`, [userId, date]);
}

/** Templates that apply to a member on a date (custom forms on their own schedule). */
export async function templatesForMember(db: Db, userId: string, date: string, kind?: string): Promise<TemplateRow[]> {
  const all = await listTemplates(db);
  const [u] = await db.query<{ job_title_id: string | null; work_days: number[] }>(`select job_title_id, work_days from users where id = $1`, [userId]);
  if (!u) return [];
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  const out: TemplateRow[] = [];
  for (const t of all) {
    if (!t.is_active || (kind && t.kind !== kind)) continue;
    const targeted = t.job_title_ids.length > 0 || t.user_ids.length > 0;
    if (targeted && !t.user_ids.includes(userId) && !(u.job_title_id && t.job_title_ids.includes(u.job_title_id))) continue;
    if (!(t.days ?? u.work_days).includes(dow)) continue;
    const [{ on }] = await db.query<{ on: boolean }>(`select feature_enabled_for($1, $2) as on`, [t.feature_key, userId]);
    if (on) out.push(t);
  }
  return out;
}

export async function responsesOf(db: Db, reportId: string): Promise<Record<string, unknown>> {
  const rows = await db.query<{ key: string; value: unknown }>(
    `select q.key, r.value from report_responses r join report_questions q on q.id = r.question_id where r.report_id = $1`, [reportId]);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Current question of a session (starting it if needed). null when finished. */
export async function currentQuestion(db: Db, reportId: string): Promise<Question | null> {
  const report = await getReport(db, reportId);
  if (!report || report.status === "submitted" || report.status === "expired") return null;
  const questions = await getQuestions(db, report.template_id);
  if (report.current_question_key) return questions.find((q) => q.key === report.current_question_key) ?? null;
  const first = firstQuestion(questions);
  await db.query(`update daily_reports set status = 'in_progress', started_at = coalesce(started_at, now()), current_question_key = $2 where id = $1`, [reportId, first?.key ?? null]);
  return first;
}

/**
 * Saves the answer to the current question and advances. Answering a
 * question that is no longer current (double tap, old message) is refused.
 */
export async function answerQuestion(db: Db, reportId: string, userId: string, questionKey: string, value: unknown): Promise<{ next: Question | null; submitted: boolean }> {
  return db.tx(async (tx) => {
    const report = await getReport(tx, reportId);
    if (!report || report.user_id !== userId) throw new DomainError("این گزارش متعلق به شما نیست.");
    if (report.status === "submitted") throw new DomainError("این گزارش قبلاً ثبت شده است.");
    if (report.status === "expired") throw new DomainError("مهلت این گزارش تمام شده است.");
    if (report.current_question_key !== questionKey) throw new DomainError("این سؤال قبلاً پاسخ داده شده است.");
    const questions = await getQuestions(tx, report.template_id);
    const q = questions.find((x) => x.key === questionKey);
    if (!q) throw new DomainError("سؤال پیدا نشد.");
    if ((value === null || value === undefined) && q.required) throw new DomainError("پاسخ به این سؤال لازم است.");
    if (value !== null && value !== undefined) {
      await tx.query(
        `insert into report_responses (report_id, question_id, value) values ($1, $2, $3::jsonb)
         on conflict (report_id, question_id) do update set value = excluded.value, answered_at = now()`, [reportId, q.id, JSON.stringify(value)]);
    }
    const next = nextQuestion(questions, q, value);
    if (next) {
      await tx.query(`update daily_reports set current_question_key = $2, status = 'in_progress' where id = $1`, [reportId, next.key]);
      return { next, submitted: false };
    }
    await tx.query(`update daily_reports set current_question_key = null, status = 'submitted', submitted_at = now() where id = $1`, [reportId]);
    await afterSubmit(tx, report, questions);
    return { next: null, submitted: true };
  });
}

/** Side effects of a submitted report: help requests, blockers, and custom-form delivery. */
async function afterSubmit(db: Db, report: ReportSession, questions: Question[]) {
  const answers = await responsesOf(db, report.id);
  const [u] = await db.query<{ full_name: string; manager_id: string | null }>(`select full_name, manager_id from users where id = $1`, [report.user_id]);
  const [t] = await db.query<{ destination: string }>(`select destination from report_templates where id = $1`, [report.template_id]);
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

  const recipientsFor = async (dest: string): Promise<string[]> => {
    const out = new Set<string>();
    if ((dest === "manager" || dest === "both") && u.manager_id) out.add(u.manager_id);
    if (dest === "admins" || dest === "both" || ((dest === "manager") && !u.manager_id)) {
      for (const a of await db.query<{ id: string }>(`select id from users where role = 'ADMIN' and status = 'active' and deleted_at is null`)) out.add(a.id);
    }
    out.delete(report.user_id);
    return [...out];
  };

  if (report.kind === "checkout") {
    if (answerKey(answers.need_help) === "yes") {
      const text = `🙋 <b>درخواست کمک</b>\n${escape(u.full_name)}\n${escape(String(answers.help_text ?? ""))}`;
      for (const r of await recipientsFor("both")) await enqueueText(db, r, text, `help:${report.id}:${r}`, { kind: "report.help", featureKey: "daily_checkout" });
    }
    return;
  }
  if (report.kind === "midday") {
    const status = answerKey(answers.status);
    if (status === "blocked") {
      await reportBlocker(db, { userId: report.user_id, category: "other", description: String(answers.detail ?? "") || "اعلام مانع در بررسی میان‌روز", source: "midday" });
    } else if (status === "need_approval" || status === "delayed") {
      const label = status === "need_approval" ? "نیازمند تأیید مدیر است" : "با تأخیر مواجه شده است";
      const text = `🕛 ${escape(u.full_name)} ${label}.${answers.detail ? `\n${escape(String(answers.detail))}` : ""}`;
      for (const r of await recipientsFor("manager")) await enqueueText(db, r, text, `midday:${report.id}:${r}`, { kind: "report.midday", featureKey: "midday_check" });
    }
    return;
  }
  // Custom form: deliver a summary to its destination.
  const lines = questions.filter((q) => q.key in answers).map((q) => `• ${escape(q.text)}\n  ${escape(describeAnswer(q, answers[q.key]))}`);
  const text = `📝 <b>${escape(report.title)}</b> — ${escape(u.full_name)}\n\n${lines.join("\n")}`;
  for (const r of await recipientsFor(t.destination)) await enqueueText(db, r, text.slice(0, 3900), `report_summary:${report.id}:${r}`, { kind: "report.summary", featureKey: "interactive_reporting" });
}

export interface ReportListRow {
  id: string; user_id: string; user_name: string; title: string; kind: string; report_date: string; status: string;
  submitted_at: string | Date | null; answers: { key: string; text: string; type: string; value: unknown; options: unknown; allow_other: boolean }[];
}

export async function listReports(db: Db, f: { date: string; templateId?: string; status?: string; userId?: string }): Promise<ReportListRow[]> {
  return db.query<ReportListRow>(
    `select d.id, d.user_id, u.full_name as user_name, t.title, t.kind, d.report_date::text as report_date, d.status, d.submitted_at,
            coalesce((select json_agg(json_build_object('key', q.key, 'text', q.text, 'type', q.type, 'value', r.value, 'options', q.options, 'allow_other', q.allow_other) order by q.sort_order)
                        from report_responses r join report_questions q on q.id = r.question_id where r.report_id = d.id), '[]'::json) as answers
       from daily_reports d join users u on u.id = d.user_id join report_templates t on t.id = d.template_id
      where d.report_date = $1::date and ($2::uuid is null or d.template_id = $2) and ($3::text is null or d.status = $3) and ($4::uuid is null or d.user_id = $4)
      order by t.kind, u.full_name`, [f.date, f.templateId ?? null, f.status ?? null, f.userId ?? null]);
}

/** Admin correction of a stored answer, with a mandatory reason. */
export async function correctAnswer(db: Db, reportId: string, questionKey: string, value: unknown, actorId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new DomainError("دلیل اصلاح را بنویسید.");
  await db.tx(async (tx) => {
    const [q] = await tx.query<{ id: string }>(
      `select q.id from report_questions q join daily_reports d on d.template_id = q.template_id where d.id = $1 and q.key = $2`, [reportId, questionKey]);
    if (!q) throw new DomainError("سؤال پیدا نشد.");
    const [prev] = await tx.query<{ value: unknown }>(`select value from report_responses where report_id = $1 and question_id = $2`, [reportId, q.id]);
    await tx.query(
      `insert into report_responses (report_id, question_id, value) values ($1, $2, $3::jsonb)
       on conflict (report_id, question_id) do update set value = excluded.value, answered_at = now()`, [reportId, q.id, JSON.stringify(value)]);
    await tx.query(`update daily_reports set corrected_by = $2, correction_reason = $3 where id = $1`, [reportId, actorId, reason]);
    await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "report.correct", entityType: "report", entityId: reportId, previous: { [questionKey]: prev?.value ?? null }, next: { [questionKey]: value }, reason });
  });
}

/** Stores a partial answer (task review progress) without advancing the form. */
export async function saveDraftAnswer(db: Db, reportId: string, userId: string, questionKey: string, value: unknown): Promise<void> {
  const report = await getReport(db, reportId);
  if (!report || report.user_id !== userId) throw new DomainError("این گزارش متعلق به شما نیست.");
  if (report.status === "submitted" || report.current_question_key !== questionKey) throw new DomainError("این سؤال دیگر فعال نیست.");
  const [q] = await db.query<{ id: string }>(`select id from report_questions where template_id = $1 and key = $2`, [report.template_id, questionKey]);
  if (!q) throw new DomainError("سؤال پیدا نشد.");
  await db.query(
    `insert into report_responses (report_id, question_id, value) values ($1, $2, $3::jsonb)
     on conflict (report_id, question_id) do update set value = excluded.value, answered_at = now()`, [reportId, q.id, JSON.stringify(value)]);
}
