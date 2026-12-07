import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isUuid } from "@/lib/members/validation";
import { createTaskAction } from "../actions";
import { loadTaskOptions } from "../options";
import { TaskForm } from "../task-form";

export default async function NewTaskPage({ searchParams }: { searchParams: Promise<{ content?: string; parent?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const options = await loadTaskOptions(getDb());
  return (
    <>
      <PageHeader title="وظیفه جدید" description="مسئول وظیفه از طریق ربات مطلع می‌شود." />
      <Card>
        <TaskForm action={createTaskAction} options={options} submitLabel="ذخیره وظیفه"
          defaults={{ contentId: isUuid(sp.content) ? sp.content : undefined, parentId: isUuid(sp.parent) ? sp.parent : undefined }} />
      </Card>
    </>
  );
}
