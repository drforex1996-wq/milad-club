/**
 * Social media calendar for the Telegram Mini App. Every change goes
 * through the same repository functions as the admin panel, so it appears
 * in the panel at once, is audited, and drives the bot's follow-ups:
 * the item's publisher (by default whoever added it) is asked about each
 * platform on the publish day, and their answer updates the system.
 */
import { tehranInstant, isIsoDate, addDays, tehranNow, weekStart } from "../dates";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { parseContentInput, type ContentInput } from "../calendar/validation";
import { isUuid } from "../members/validation";
import { listPlatforms } from "../repo/catalog";
import { contentTypes, createContent, getContent, listContent, setContentStatus, updateContent, type ContentRow } from "../repo/content";
import { recordPublication } from "../repo/publication";
import type { MiniUser } from "./auth";

export interface MiniItem {
  id: string;
  title: string;
  date: string;
  time: string | null;
  typeId: string | null;
  type: string | null;
  topic: string | null;
  caption: string | null;
  notes: string | null;
  stage: string;
  status: "active" | "done" | "cancelled";
  publisher: string | null;
  platforms: { id: string; name: string; status: string | null }[];
}

const toItem = (r: ContentRow): MiniItem => ({
  id: r.id, title: r.title, date: r.publish_date, time: r.publish_time, typeId: r.content_type_id, type: r.content_type,
  topic: r.topic, caption: r.caption, notes: r.notes, stage: r.stage_name, status: r.status, publisher: r.publisher,
  platforms: r.platforms.map((p) => ({ id: p.id, name: p.name, status: p.status })),
});

/** The week (Saturday to Friday) that contains `date`, with its items. */
export async function weekData(db: Db, date: string | null, now = new Date()) {
  const start = weekStart(date && isIsoDate(date) ? date : tehranNow(now).date);
  const end = addDays(start, 6);
  const [rows, platforms, types] = await Promise.all([
    listContent(db, { from: start, to: end }),
    listPlatforms(db, false),
    contentTypes(db),
  ]);
  return {
    start, end, today: tehranNow(now).date,
    items: rows.map(toItem),
    platforms: platforms.map((p) => ({ id: p.id, name: p.name })),
    types: types.map((t) => ({ id: t.id, name: t.name })),
  };
}

/** Fields the Mini App can set. Everything else on an item is kept as is. */
export interface MiniItemInput {
  title?: unknown; date?: unknown; time?: unknown; typeId?: unknown; platformIds?: unknown;
  topic?: unknown; caption?: unknown; notes?: unknown;
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const ids = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

function parse(body: MiniItemInput, base: ContentRow | null) {
  const platformIds = ids(body.platformIds);
  if (!platformIds.length) return { ok: false as const, errors: { platform_ids: "دست‌کم یک پلتفرم انتخاب کنید." } };
  const form: Record<string, string | string[]> = {
    title: str(body.title), publish_date: str(body.date), publish_time: str(body.time),
    content_type_id: str(body.typeId), platform_ids: platformIds,
    topic: str(body.topic), caption: str(body.caption), notes: str(body.notes),
  };
  if (base) {
    // Keep what the Mini App does not show.
    const keep: Record<string, string | null | undefined> = {
      campaign_id: base.campaign_id, audience: base.audience, scenario: base.scenario, cta: base.cta,
      producer_id: base.producer_id, designer_id: base.designer_id, editor_id: base.editor_id,
      publisher_id: base.publisher_id, approver_id: base.approver_id, priority: base.priority,
    };
    for (const [k, v] of Object.entries(keep)) if (v) form[k] = v;
    if (base.deadline) {
      const d = new Date(base.deadline);
      const t = tehranNow(d);
      form.deadline_date = t.date;
      form.deadline_time = t.time;
    }
  }
  return parseContentInput(form, tehranInstant);
}

function assertId(id: string) {
  if (!isUuid(id)) throw new DomainError("شناسه نامعتبر است.");
}

export async function createMiniItem(db: Db, user: MiniUser, body: MiniItemInput): Promise<{ ok: true; id: string } | { ok: false; errors: Record<string, string> }> {
  const p = parse(body, null);
  if (!p.ok) return p;
  // Whoever adds the item publishes it unless an admin assigns someone else
  // in the panel, so the bot asks them about it on the publish day.
  const input: ContentInput = { ...p.value, publisherId: user.userId };
  const id = await createContent(db, input, user.userId, undefined, user.isAdmin ? "admin" : "member");
  return { ok: true, id };
}

export async function updateMiniItem(db: Db, user: MiniUser, id: string, body: MiniItemInput): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
  assertId(id);
  const base = await getContent(db, id);
  if (!base) throw new DomainError("محتوا پیدا نشد.");
  const p = parse(body, base);
  if (!p.ok) return p;
  await updateContent(db, id, p.value, user.userId, "ویرایش از مینی‌اپ تلگرام", user.isAdmin ? "admin" : "member");
  return { ok: true };
}

export async function cancelMiniItem(db: Db, user: MiniUser, id: string): Promise<void> {
  assertId(id);
  if (!(await getContent(db, id))) throw new DomainError("محتوا پیدا نشد.");
  await setContentStatus(db, id, "cancelled", user.userId, "لغو از مینی‌اپ تلگرام", user.isAdmin ? "admin" : "member");
}

/** Quick publication status from the Mini App (same rules as the bot). */
export async function markMiniPublication(db: Db, user: MiniUser, id: string, platformId: string, status: unknown, reason: unknown): Promise<void> {
  assertId(id);
  assertId(platformId);
  const s = str(status);
  if (s !== "published" && s !== "not_published") throw new DomainError("وضعیت نامعتبر است.");
  await recordPublication(db, { contentId: id, platformId, status: s, reason: s === "not_published" ? str(reason) || "other" : undefined },
    { userId: user.userId, isAdmin: user.isAdmin });
}
