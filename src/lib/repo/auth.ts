import { generateToken, hashPassword, sha256Hex, verifyPassword } from "../crypto";
import type { Db } from "../db-types";
import { writeAudit } from "./audit";

export const SESSION_TTL_HOURS = 24 * 7;
export const SESSION_IDLE_HOURS = 12;
export const LOGIN_WINDOW_MINUTES = 15;
export const MAX_FAILURES_PER_ACCOUNT = 5;
export const MAX_FAILURES_PER_IP = 20;

export interface SessionUser {
  sessionId: string;
  userId: string;
  fullName: string;
  email: string;
}

// Verified against when the email is unknown, so response time does not reveal which emails exist.
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword("not-a-real-password-0"));

export type LoginResult =
  | { ok: true; token: string; user: SessionUser }
  | { ok: false; reason: "invalid" | "rate_limited" };

export async function login(db: Db, emailRaw: string, password: string, meta: { ip: string | null; userAgent: string | null }): Promise<LoginResult> {
  const email = emailRaw.trim().toLowerCase().slice(0, 200);
  const [{ by_account, by_ip }] = await db.query<{ by_account: number; by_ip: number }>(
    `select count(*) filter (where identifier = $1)::int as by_account,
            count(*) filter (where $2::text is not null and ip = $2)::int as by_ip
       from login_attempts
      where not succeeded and created_at > now() - make_interval(mins => $3::int)
        and (identifier = $1 or ($2::text is not null and ip = $2))`,
    [email, meta.ip, LOGIN_WINDOW_MINUTES],
  );
  if (by_account >= MAX_FAILURES_PER_ACCOUNT || by_ip >= MAX_FAILURES_PER_IP) {
    return { ok: false, reason: "rate_limited" };
  }

  const [user] = await db.query<{ id: string; full_name: string; email: string; password_hash: string | null }>(
    `select id, full_name, email::text as email, password_hash from users
      where email = $1::citext and role = 'ADMIN' and status = 'active' and deleted_at is null`,
    [email],
  );
  const valid = user?.password_hash ? await verifyPassword(password, user.password_hash) : (await verifyPassword(password, await getDummyHash()), false);

  await db.query(`insert into login_attempts (identifier, ip, succeeded) values ($1, $2, $3)`, [email, meta.ip, valid]);
  if (!valid || !user) return { ok: false, reason: "invalid" };

  const token = generateToken();
  const [{ id: sessionId }] = await db.query<{ id: string }>(
    `insert into admin_sessions (user_id, token_hash, ip, user_agent, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(hours => $5::int)) returning id`,
    [user.id, sha256Hex(token), meta.ip, meta.userAgent?.slice(0, 300) ?? null, SESSION_TTL_HOURS],
  );
  await writeAudit(db, { actorUserId: user.id, actorType: "admin", action: "auth.login", entityType: "user", entityId: user.id, ip: meta.ip });
  return { ok: true, token, user: { sessionId, userId: user.id, fullName: user.full_name, email: user.email } };
}

/** Returns the signed-in admin, or null. Expired, idle, revoked or demoted sessions fail. */
export async function getSession(db: Db, token: string | null | undefined): Promise<SessionUser | null> {
  if (!token || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await db.query<{ session_id: string; user_id: string; full_name: string; email: string; stale: boolean }>(
    `select s.id as session_id, u.id as user_id, u.full_name, u.email::text as email,
            s.last_seen_at < now() - interval '5 minutes' as stale
       from admin_sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now()
        and s.last_seen_at > now() - make_interval(hours => $2::int)
        and u.role = 'ADMIN' and u.status = 'active' and u.deleted_at is null`,
    [sha256Hex(token), SESSION_IDLE_HOURS],
  );
  if (!row) return null;
  if (row.stale) {
    await db.query(`update admin_sessions set last_seen_at = now() where id = $1`, [row.session_id]);
    await db.query(`update users set last_activity_at = now() where id = $1`, [row.user_id]);
  }
  return { sessionId: row.session_id, userId: row.user_id, fullName: row.full_name, email: row.email };
}

export async function logout(db: Db, token: string | null | undefined): Promise<void> {
  if (!token) return;
  await db.query(`update admin_sessions set revoked_at = now() where token_hash = $1 and revoked_at is null`, [sha256Hex(token)]);
}
