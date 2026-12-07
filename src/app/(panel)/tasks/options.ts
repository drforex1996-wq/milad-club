import { addDays, tehranNow } from "@/lib/dates";
import type { Db } from "@/lib/db-types";
import { memberOptions } from "@/lib/repo/members";
import { taskOptions } from "@/lib/repo/tasks";
import type { TaskFormOptions } from "./task-form";

export async function loadTaskOptions(db: Db): Promise<TaskFormOptions> {
  const today = tehranNow().date;
  const [people, tasks, content] = await Promise.all([
    memberOptions(db), taskOptions(db),
    db.query<{ id: string; title: string }>(
      `select id, title from content_items where deleted_at is null and status = 'active' and publish_date between $1::date and $2::date order by publish_date limit 300`,
      [addDays(today, -30), addDays(today, 90)]),
  ]);
  return { people, tasks, content };
}
