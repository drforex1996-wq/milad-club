import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-bold">صفحه پیدا نشد</h1>
      <Link href="/" className="text-brand hover:underline">بازگشت به داشبورد</Link>
    </main>
  );
}
