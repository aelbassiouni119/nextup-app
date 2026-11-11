import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { listInvitations } from "@/server/data/invitations";
import { InviteManager } from "./invite-manager";

export const metadata: Metadata = { title: "Invitations" };

export default async function InvitesPage({ params }: PageProps<"/g/[groupId]/group/invites">) {
  const { groupId } = await params;
  const { group, role } = await getGroupContext(groupId);
  if (!canManage(role)) notFound();

  const invitations = await listInvitations(group.id, group.timezone);

  return (
    <>
      <PageHeader
        title="Invitations"
        subtitle="Next Up is invite-only. Each link lets people into this group only."
        backHref={`/g/${group.id}/group`}
      />
      <InviteManager
        groupId={group.id}
        groupName={group.name}
        invitations={invitations}
        appUrl={process.env.NEXT_PUBLIC_APP_URL!}
      />
    </>
  );
}
