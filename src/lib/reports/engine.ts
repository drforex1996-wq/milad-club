/**
 * Report engine: pure functions for menu-driven forms with conditional
 * logic. The database stores questions, rules and answers; the bot and
 * the panel use these functions to move through a form.
 */
import { toLatinDigits } from "../time";

export type QuestionType =
  | "yes_no" | "single" | "multi" | "number" | "rating" | "text" | "url"
  | "image" | "video" | "voice" | "file" | "task_review";

export const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: "yes_no", label: "بله / خیر" },
  { value: "single", label: "یک گزینه" },
  { value: "multi", label: "چند گزینه" },
  { value: "number", label: "عدد" },
  { value: "rating", label: "امتیاز ۱ تا ۵" },
  { value: "text", label: "متن" },
  { value: "url", label: "لینک" },
  { value: "image", label: "تصویر" },
  { value: "video", label: "ویدیو" },
  { value: "voice", label: "صدا" },
  { value: "file", label: "فایل" },
  { value: "task_review", label: "مرور وظایف باز" },
];

export interface Option { value: string; label: string }
export interface Rule { when: string; goto: string }

export interface Question {
  id: string;
  key: string;
  sort_order: number;
  text: string;
  type: QuestionType;
  required: boolean;
  options: Option[];
  rules: Rule[];
  allow_other: boolean;
}

export const OTHER = "__other";

export function optionsFor(q: Question): Option[] {
  if (q.type === "yes_no") return [{ value: "yes", label: "بله" }, { value: "no", label: "خیر" }];
  if (q.type === "rating") return [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: "⭐".repeat(n) }));
  const opts = [...q.options];
  if (q.allow_other && (q.type === "single" || q.type === "multi")) opts.push({ value: OTHER, label: "سایر" });
  return opts;
}

/** Answers are stored as JSON; this is their comparable string form for rules. */
export function answerKey(value: unknown): string {
  if (value && typeof value === "object" && "choice" in (value as Record<string, unknown>)) {
    return String((value as { choice: unknown }).choice);
  }
  if (Array.isArray(value)) return value.map(String).join(",");
  return value === null || value === undefined ? "" : String(value);
}

/** The question after `current` given its answer, or null at the end. */
export function nextQuestion(questions: Question[], current: Question, answer: unknown): Question | null {
  const ordered = [...questions].sort((a, b) => a.sort_order - b.sort_order);
  const key = answerKey(answer);
  const multi = Array.isArray(answer) ? answer.map(String) : null;
  for (const rule of current.rules ?? []) {
    const match = rule.when === "*" || rule.when === key || (multi?.includes(rule.when) ?? false)
      || (rule.when === "__skipped" && (answer === null || answer === undefined));
    if (!match) continue;
    if (rule.goto === "end") return null;
    return ordered.find((q) => q.key === rule.goto) ?? null;
  }
  const idx = ordered.findIndex((q) => q.key === current.key);
  return ordered[idx + 1] ?? null;
}

export function firstQuestion(questions: Question[]): Question | null {
  return [...questions].sort((a, b) => a.sort_order - b.sort_order)[0] ?? null;
}

/** Rules may only jump forward (prevents loops) and to known keys. */
export function validateRules(questions: Question[]): string | null {
  const ordered = [...questions].sort((a, b) => a.sort_order - b.sort_order);
  const pos = new Map(ordered.map((q, i) => [q.key, i]));
  for (const q of ordered) {
    for (const r of q.rules ?? []) {
      if (r.goto === "end") continue;
      const target = pos.get(r.goto);
      if (target === undefined) return `در سؤال «${q.text}» مقصد «${r.goto}» وجود ندارد.`;
      if (target <= pos.get(q.key)!) return `در سؤال «${q.text}» پرش فقط به سؤال‌های بعدی مجاز است.`;
    }
  }
  return null;
}

export type ParsedAnswer = { ok: true; value: unknown } | { ok: false; error: string };

/** Validates free input (typed text / numbers / links). Choices are validated by optionsFor. */
export function parseTypedAnswer(q: Question, raw: string): ParsedAnswer {
  const text = raw.trim();
  if (!text) return { ok: false, error: "پاسخ خالی است." };
  switch (q.type) {
    case "number": {
      const n = Number(toLatinDigits(text).replace(/[,٬]/g, ""));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: "یک عدد وارد کن." };
    }
    case "url":
      return /^https?:\/\/\S+$/i.test(text) ? { ok: true, value: text.slice(0, 1000) } : { ok: false, error: "لینک باید با http یا https شروع شود." };
    case "text":
      return text.length <= 2000 ? { ok: true, value: text } : { ok: false, error: "متن حداکثر ۲۰۰۰ کاراکتر است." };
    default:
      return { ok: false, error: "برای این سؤال از دکمه‌ها استفاده کن." };
  }
}

export function choiceAnswer(q: Question, value: string): ParsedAnswer {
  const valid = optionsFor(q).some((o) => o.value === value);
  if (!valid) return { ok: false, error: "گزینه نامعتبر است." };
  if (q.type === "yes_no") return { ok: true, value };
  if (q.type === "rating") return { ok: true, value: Number(value) };
  return { ok: true, value };
}

/** Human-readable answer for summaries. */
export function describeAnswer(q: Question, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object" && !Array.isArray(value)) {
    const v = value as Record<string, unknown>;
    if ("other" in v) return `سایر: ${String(v.other)}`;
    if ("file_id" in v) return `[${q.type}]`;
    if ("tasks" in v) return `${(v.tasks as unknown[]).length} وظیفه بررسی شد`;
  }
  const opts = optionsFor(q);
  if (Array.isArray(value)) return value.map((x) => opts.find((o) => o.value === String(x))?.label ?? String(x)).join("، ");
  return opts.find((o) => o.value === String(value))?.label ?? String(value);
}

export const MEDIA_TYPES: QuestionType[] = ["image", "video", "voice", "file"];
