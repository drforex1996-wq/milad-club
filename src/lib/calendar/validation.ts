import { isIsoDate } from "../dates";
import { isUuid, type ParseResult, type RawForm } from "../members/validation";
import { parseTimeOfDay } from "../time";

export type Priority = "low" | "normal" | "high" | "urgent";
export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: "low", label: "کم" }, { value: "normal", label: "عادی" }, { value: "high", label: "زیاد" }, { value: "urgent", label: "فوری" },
];

export interface ContentInput {
  title: string;
  topic: string | null;
  contentTypeId: string | null;
  campaignId: string | null;
  audience: string | null;
  publishDate: string;
  publishTime: string | null;
  scenario: string | null;
  caption: string | null;
  cta: string | null;
  producerId: string | null;
  designerId: string | null;
  editorId: string | null;
  publisherId: string | null;
  approverId: string | null;
  deadline: string | null; // ISO instant
  priority: Priority;
  platformIds: string[];
  notes: string | null;
}

function s(form: RawForm, k: string): string {
  const v = form[k];
  return (Array.isArray(v) ? v[0] ?? "" : v ?? "").trim();
}
function list(form: RawForm, k: string): string[] {
  const v = form[k];
  return v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => x.trim()).filter(Boolean);
}

/** deadline_date + deadline_time (Tehran) → ISO instant, via the caller's converter. */
export function parseContentInput(form: RawForm, toInstant: (date: string, time: string) => Date): ParseResult<ContentInput> {
  const errors: Record<string, string> = {};
  const title = s(form, "title").replace(/\s+/g, " ");
  if (title.length < 2 || title.length > 200) errors.title = "عنوان باید بین ۲ تا ۲۰۰ کاراکتر باشد.";
  const publishDate = s(form, "publish_date");
  if (!isIsoDate(publishDate)) errors.publish_date = "تاریخ انتشار را انتخاب کنید.";
  let publishTime: string | null = null;
  if (s(form, "publish_time")) {
    publishTime = parseTimeOfDay(s(form, "publish_time"));
    if (!publishTime) errors.publish_time = "ساعت نامعتبر است.";
  }
  const uuidField = (k: string) => {
    const v = s(form, k);
    if (!v) return null;
    if (!isUuid(v)) { errors[k] = "مقدار نامعتبر است."; return null; }
    return v;
  };
  const priority = (s(form, "priority") || "normal") as Priority;
  if (!PRIORITIES.some((p) => p.value === priority)) errors.priority = "اولویت نامعتبر است.";
  let deadline: string | null = null;
  if (s(form, "deadline_date")) {
    const t = s(form, "deadline_time") ? parseTimeOfDay(s(form, "deadline_time")) : "18:00";
    if (!isIsoDate(s(form, "deadline_date")) || !t) errors.deadline_date = "ددلاین نامعتبر است.";
    else deadline = toInstant(s(form, "deadline_date"), t).toISOString();
  }
  const platformIds = [...new Set(list(form, "platform_ids"))];
  if (platformIds.some((p) => !isUuid(p))) errors.platform_ids = "پلتفرم نامعتبر است.";
  const text = (k: string, max: number) => {
    const v = s(form, k);
    if (v.length > max) errors[k] = `حداکثر ${max} کاراکتر.`;
    return v || null;
  };
  const value: ContentInput = {
    title, publishDate, publishTime, priority, deadline, platformIds,
    topic: text("topic", 300), audience: text("audience", 300), scenario: text("scenario", 10000),
    caption: text("caption", 5000), cta: text("cta", 300), notes: text("notes", 5000),
    contentTypeId: uuidField("content_type_id"), campaignId: uuidField("campaign_id"),
    producerId: uuidField("producer_id"), designerId: uuidField("designer_id"), editorId: uuidField("editor_id"),
    publisherId: uuidField("publisher_id"), approverId: uuidField("approver_id"),
  };
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

export interface TaskInput {
  title: string;
  description: string | null;
  assigneeId: string | null;
  collaboratorIds: string[];
  priority: Priority;
  startDate: string | null;
  deadline: string | null;
  status: TaskStatus;
  progress: number;
  parentId: string | null;
  contentId: string | null;
  campaignId: string | null;
  approverId: string | null;
  dependsOn: string[];
  fileRef: string | null;
  notes: string | null;
  estimatedHours: number | null;
  recurrence: Record<string, unknown> | null;
}

export type TaskStatus = "todo" | "in_progress" | "blocked" | "under_review" | "completed" | "delayed" | "cancelled";
export const TASK_STATUSES: { value: TaskStatus; label: string; emoji: string }[] = [
  { value: "todo", label: "برای انجام", emoji: "⚪" },
  { value: "in_progress", label: "در حال انجام", emoji: "🔵" },
  { value: "blocked", label: "مسدود", emoji: "🔴" },
  { value: "under_review", label: "در حال بررسی", emoji: "🟣" },
  { value: "completed", label: "تکمیل‌شده", emoji: "✅" },
  { value: "delayed", label: "با تأخیر", emoji: "🟠" },
  { value: "cancelled", label: "لغوشده", emoji: "⛔" },
];
export const taskStatusLabel = (s: string) => TASK_STATUSES.find((x) => x.value === s)?.label ?? s;

export function parseTaskInput(form: RawForm, toInstant: (date: string, time: string) => Date, selfId?: string): ParseResult<TaskInput> {
  const errors: Record<string, string> = {};
  const title = s(form, "title").replace(/\s+/g, " ");
  if (title.length < 2 || title.length > 200) errors.title = "عنوان باید بین ۲ تا ۲۰۰ کاراکتر باشد.";
  const uuidField = (k: string) => {
    const v = s(form, k);
    if (!v) return null;
    if (!isUuid(v)) { errors[k] = "مقدار نامعتبر است."; return null; }
    return v;
  };
  const uuidList = (k: string) => {
    const v = [...new Set(list(form, k))];
    if (v.some((x) => !isUuid(x))) errors[k] = "مقدار نامعتبر است.";
    return v.filter(isUuid);
  };
  const status = (s(form, "status") || "todo") as TaskStatus;
  if (!TASK_STATUSES.some((x) => x.value === status)) errors.status = "وضعیت نامعتبر است.";
  const priority = (s(form, "priority") || "normal") as Priority;
  if (!PRIORITIES.some((p) => p.value === priority)) errors.priority = "اولویت نامعتبر است.";
  const startDate = s(form, "start_date") || null;
  if (startDate && !isIsoDate(startDate)) errors.start_date = "تاریخ نامعتبر است.";
  let deadline: string | null = null;
  if (s(form, "deadline_date")) {
    const t = s(form, "deadline_time") ? parseTimeOfDay(s(form, "deadline_time")) : "18:00";
    if (!isIsoDate(s(form, "deadline_date")) || !t) errors.deadline_date = "ددلاین نامعتبر است.";
    else deadline = toInstant(s(form, "deadline_date"), t).toISOString();
  }
  const progress = Number(s(form, "progress") || "0");
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) errors.progress = "درصد پیشرفت بین ۰ تا ۱۰۰.";
  const estRaw = s(form, "estimated_hours");
  const estimatedHours = estRaw ? Number(estRaw) : null;
  if (estimatedHours !== null && (!Number.isFinite(estimatedHours) || estimatedHours < 0 || estimatedHours > 1000)) errors.estimated_hours = "عدد نامعتبر.";
  const parentId = uuidField("parent_id");
  if (parentId && parentId === selfId) errors.parent_id = "وظیفه نمی‌تواند زیرمجموعه خودش باشد.";
  const dependsOn = uuidList("depends_on").filter((d) => d !== selfId);

  let recurrence: Record<string, unknown> | null = null;
  const freq = s(form, "recurrence_freq");
  if (freq) {
    recurrence = {
      freq, days: list(form, "recurrence_days").map(Number), day: Number(s(form, "recurrence_day") || 0),
      until: s(form, "recurrence_until") || undefined, deadline_time: parseTimeOfDay(s(form, "deadline_time") || "18:00") ?? "18:00",
      working_days_only: s(form, "recurrence_working_days") === "on",
    };
  }
  const value: TaskInput = {
    title, status, priority, startDate, deadline, progress, parentId, dependsOn, estimatedHours, recurrence,
    description: s(form, "description").slice(0, 5000) || null,
    assigneeId: uuidField("assignee_id"), collaboratorIds: uuidList("collaborator_ids"),
    contentId: uuidField("content_id"), campaignId: uuidField("campaign_id"), approverId: uuidField("approver_id"),
    fileRef: s(form, "file_ref").slice(0, 1000) || null, notes: s(form, "notes").slice(0, 5000) || null,
  };
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}
