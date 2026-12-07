"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/lib/actions";
import { clientIp, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { login } from "@/lib/repo/auth";
import { headers } from "next/headers";

export async function loginAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const email = String(fd.get("email") ?? "");
  const password = String(fd.get("password") ?? "");
  if (!email || !password) return { ok: false, message: "ایمیل و رمز عبور را وارد کنید.", values: { email } };

  const result = await login(getDb(), email, password, {
    ip: await clientIp(),
    userAgent: (await headers()).get("user-agent"),
  });
  if (!result.ok) {
    return {
      ok: false,
      values: { email },
      message: result.reason === "rate_limited"
        ? "تلاش‌های ناموفق زیادی ثبت شده است. ۱۵ دقیقه دیگر دوباره تلاش کنید."
        : "ایمیل یا رمز عبور درست نیست.",
    };
  }
  await setSessionCookie(result.token);
  redirect("/");
}
