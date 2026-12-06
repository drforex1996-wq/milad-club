import { ModuleOff } from "@/components/module-off";
import { Card, PageHeader } from "@/components/ui";
import { moduleOn } from "@/lib/auth/guard";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listPlatforms } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import { createCampaignAction } from "../actions";
import { CampaignForm } from "../campaign-form";

export default async function NewCampaignPage() {
  await requireAdmin();
  if (!(await moduleOn("campaign_management"))) return <><PageHeader title="کمپین جدید" /><ModuleOff name="مدیریت کمپین" /></>;
  const db = getDb();
  const [people, platforms] = await Promise.all([memberOptions(db), listPlatforms(db, false)]);
  return (
    <>
      <PageHeader title="کمپین جدید" />
      <Card><CampaignForm action={createCampaignAction} people={people} platforms={platforms} submit="ایجاد کمپین" /></Card>
    </>
  );
}
