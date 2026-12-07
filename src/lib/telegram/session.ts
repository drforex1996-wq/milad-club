import type { Db } from "../db-types";

/** What the bot is waiting for from a member's next message. */
export type BotState =
  | { kind: "report_text"; reportId: string; qkey: string }
  | { kind: "report_other"; reportId: string; qkey: string }
  | { kind: "report_multi"; reportId: string; qkey: string; picked: string[] }
  | { kind: "report_media"; reportId: string; qkey: string; media: string }
  | { kind: "blocker_text"; category: string; taskId: string | null }
  | { kind: "time_reason"; taskId: string | null }
  | { kind: "pub_reason_text"; contentId: string; platformId: string }
  | { kind: "pub_url"; contentId: string; platformId: string }
  | { kind: "offcal_title"; platformId: string }
  | { kind: "offcal_url"; platformId: string; title: string }
  | { kind: "broadcast_text"; audience: { type: string; id?: string } }
  | { kind: "broadcast_confirm"; audience: { type: string; id?: string }; text: string }
  | { kind: "media_select"; draftId: string; ids: string[] }
  | { kind: "media_confirm"; draftId: string; audience: Record<string, unknown> }
  | { kind: "version_note"; draftId: string; contentId: string }
  | { kind: "approval_comment"; contentId: string; versionId: string; decision: string }
  | { kind: "idea_title" }
  | { kind: "idea_description"; ideaId: string }
  | { kind: "idea_link"; ideaId: string }
  | { kind: "idea_reply"; ideaId: string }
  | { kind: "ai_question" };

const TTL_MINUTES = 30;

export async function getState(db: Db, userId: string): Promise<BotState | null> {
  const [r] = await db.query<{ state: BotState }>(`select state from bot_sessions where user_id = $1 and expires_at > now()`, [userId]);
  return r?.state ?? null;
}

export async function setState(db: Db, userId: string, state: BotState): Promise<void> {
  await db.query(
    `insert into bot_sessions (user_id, state, expires_at) values ($1, $2::jsonb, now() + make_interval(mins => $3::int))
     on conflict (user_id) do update set state = excluded.state, expires_at = excluded.expires_at, updated_at = now()`,
    [userId, JSON.stringify(state), TTL_MINUTES]);
}

export async function clearState(db: Db, userId: string): Promise<void> {
  await db.query(`delete from bot_sessions where user_id = $1`, [userId]);
}
