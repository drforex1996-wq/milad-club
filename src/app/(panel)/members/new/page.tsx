import { Card, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createMemberAction } from "../actions";
import { MemberForm } from "../member-form";
import { loadMemberFormOptions } from "../options";

export default async function NewMemberPage() {
  await requireAdmin();
  const options = await loadMemberFormOptions(getDb());
  return (
    <>
      <PageHeader title="عضو جدید" description="پس از ذخیره، لینک دعوت ربات را از صفحه عضو بسازید." />
      <Card>
        <MemberForm action={createMemberAction} options={options} submitLabel="ذخیره عضو" />
      </Card>
    </>
  );
}
