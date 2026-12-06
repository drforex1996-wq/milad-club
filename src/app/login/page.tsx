import { redirect } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { currentAdmin } from "@/lib/auth/session";
import { loginAction } from "./actions";

export const metadata = { title: "ورود | Milad Marketing Control Center" };

export default async function LoginPage() {
  let signedIn = false;
  try {
    signedIn = !!(await currentAdmin());
  } catch {
    signedIn = false;
  }
  if (signedIn) redirect("/");

  return (
    <main className="flex min-h-screen items-center justify-center bg-dark p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl dark:bg-slate-900">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">MC</div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">Milad Marketing Control Center</h1>
          <p className="mt-1 text-sm text-slate-500">پنل مدیریت تیم مارکتینگ بازار میلاد</p>
        </div>
        <ActionForm action={loginAction} className="space-y-4">
          <TextField name="email" label="ایمیل" type="email" dir="ltr" required autoComplete="username" />
          <TextField name="password" label="رمز عبور" type="password" dir="ltr" required autoComplete="current-password" />
          <div className="pt-2 [&>button]:w-full">
            <SubmitButton>ورود</SubmitButton>
          </div>
        </ActionForm>
      </div>
    </main>
  );
}
