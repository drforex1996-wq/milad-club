import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { isIsoDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { createContentAction } from "../actions";
import { ContentForm } from "../content-form";
import { loadContentOptions } from "../options";

export default async function NewContentPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requireAdmin();
  const { date } = await searchParams;
  const options = await loadContentOptions(getDb());
  return (
    <>
      <PageHeader title="محتوای جدید" />
      <Card><ContentForm action={createContentAction} options={options} defaultDate={date && isIsoDate(date) ? date : undefined} submitLabel="ذخیره محتوا" /></Card>
    </>
  );
}
