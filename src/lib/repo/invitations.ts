import { generateToken, sha256Hex } from "../crypto";
import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

export interface InvitationRow {
  id: string;
  created_at: string | Date;
  expires_at: string | Date;
  used_at: string | Date | null;
  revoked_at: string | Date | null;
  created_by_name: string | null;
  state: "open" | "used" | "expired" | "revoked";
}

export async function listInvitations(db: Db, userId: string): Promise<InvitationRow[]> {
  return db.query<InvitationRow>(
    `select i.id, i.created_at, i.expires_at, i.used_at, i.revoked_at, u.full_name as created_by_name,
            case when i.revoked_at is not null then 'revoked'
                 when i.use_count >= i.max_uses then 'used'
                 when i.expires_at <= now() then 'expired'
                 else 'open' end as state
       from invitations i left join users u on u.id = i.created_by
      where i.user_id = $1 order by i.created_at desc limit 10`,
    [userId],
  );
}

export function inviteLink(botUsername: string, token: string): string {
  return `https://t.me/${botUsername.replace(/^@/, "")}?start=${token}`;
}

/**
 * Creates a single-use invitation and revokes any earlier open one.
 * The plain token is returned once and never stored.
 */
export async function issueInvitation(db: Db, userId: string, ttlHours: number, actorId: string | null): Promise<{ token: string; expiresAt: Date }> {
  const linked = await db.query(`select 1 from telegram_accounts where user_id = $1 and unlinked_at is null`, [userId]);
  if (linked.length) throw new DomainError("این عضو به تلگرام متصل است. برای اتصال حساب دیگر، ابتدا اتصال فعلی را قطع کنید.");
  const token = generateToken();
  try {
    await db.query(`select issue_invitation($1::uuid, $2, make_interval(hours => $3::int), $4::uuid)`, [userId, sha256Hex(token), ttlHours, actorId]);
  } catch (err) {
    const msg = String((err as Error)?.message ?? "");
    if (msg.includes("user inactive")) throw new DomainError("برای عضو غیرفعال نمی‌توان دعوت‌نامه ساخت.");
    if (msg.includes("user not found")) throw new DomainError("عضو پیدا نشد.");
    throw err;
  }
  return { token, expiresAt: new Date(Date.now() + ttlHours * 3600_000) };
}

export async function revokeInvitations(db: Db, userId: string, actorId: string | null): Promise<number> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update invitations set revoked_at = now(), revoked_by = $2
        where user_id = $1 and revoked_at is null and use_count < max_uses and expires_at > now() returning id`,
      [userId, actorId],
    );
    if (rows.length) await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "invitation.revoke", entityType: "user", entityId: userId, next: { revoked: rows.length } });
    return rows.length;
  });
}
