import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GroupForm } from "@/components/group-form";
import { PageHeader } from "@/components/page-header";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";

export const metadata: Metadata = { title: "Group settings" };

export default async function SettingsPage({ params }: PageProps<"/g/[groupId]/group/settings">) {
  const { groupId } = await params;
  const { group, role } = await getGroupContext(groupId);
  if (!canManage(role)) notFound();

  return (
    <>
      <PageHeader title="Settings" backHref={`/g/${group.id}/group`} />
      <GroupForm
        groupId={group.id}
        initial={{
          name: group.name,
          description: group.description ?? "",
          timezone: group.timezone,
          currency: group.currency,
        }}
      />
    </>
  );
}
