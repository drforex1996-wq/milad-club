"use server";

import { redirect } from "next/navigation";
import { clearSessionCookie, readSessionToken } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { logout } from "@/lib/repo/auth";

export async function logoutAction(): Promise<void> {
  await logout(getDb(), await readSessionToken());
  await clearSessionCookie();
  redirect("/login");
}
