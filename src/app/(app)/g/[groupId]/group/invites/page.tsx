import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { InviteManager, type Invitation } from "./invite-manager";

export const metadata: Metadata = { title: "Invitations" };

export default async function InvitesPage({ params }: PageProps<"/g/[groupId]/group/invites">) {
  const { groupId } = await params;
  const { group, role } = await getGroupContext(groupId);
  if (!canManage(role)) notFound();

  const supabase = await createClient();
  const { data } = await supabase
    .from("group_invitations")
    .select("id, email, max_uses, uses, expires_at, revoked_at, created_at")
    .eq("group_id", group.id)
    .order("created_at", { ascending: false });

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
        timezone={group.timezone}
        invitations={(data ?? []) as Invitation[]}
        appUrl={process.env.NEXT_PUBLIC_APP_URL!}
      />
    </>
  );
}
