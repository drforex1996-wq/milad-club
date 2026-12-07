import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "../db";
import { env } from "../env";
import { getSession, SESSION_TTL_HOURS, type SessionUser } from "../repo/auth";

/** __Host- prefix: Secure, path=/ and no Domain are enforced by the browser. */
export function sessionCookieName(): string {
  return env.isProduction ? "__Host-mc_session" : "mc_session";
}

export async function readSessionToken(): Promise<string | null> {
  return (await cookies()).get(sessionCookieName())?.value ?? null;
}

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(sessionCookieName(), token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_HOURS * 3600,
  });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(sessionCookieName());
}

export async function currentAdmin(): Promise<SessionUser | null> {
  return getSession(getDb(), await readSessionToken());
}

/**
 * Use in every panel page AND every server action: server actions are
 * public endpoints, so the layout check alone is not enough.
 */
export async function requireAdmin(): Promise<SessionUser> {
  const admin = await currentAdmin();
  if (!admin) redirect("/login");
  return admin;
}

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}
