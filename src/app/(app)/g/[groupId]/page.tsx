import { RefreshCw } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";

export const metadata: Metadata = { title: "Home" };

const MIN_MEMBERS_TO_START = 3;

export default async function GroupHome({ params }: PageProps<"/g/[groupId]">) {
  const { groupId } = await params;
  const { group, role, members } = await getGroupContext(groupId);
  const missing = Math.max(0, MIN_MEMBERS_TO_START - members.length);

  return (
    <>
      <PageHeader title={group.name} subtitle={group.description ?? undefined} />

      <Link
        href={`/g/${group.id}/group/members`}
        className="mb-4 flex items-center justify-between rounded-card bg-card px-5 py-4"
        aria-label={`${members.length} ${members.length === 1 ? "member" : "members"}. View members`}
      >
        <div className="flex -space-x-2">
          {members.slice(0, 6).map((m) => (
            <Avatar
              key={m.profile.id}
              name={m.profile.display_name}
              id={m.profile.id}
              url={m.avatarUrl}
              size={36}
              className="ring-2 ring-card"
            />
          ))}
        </div>
        <span className="text-[15px] text-muted-foreground">
          {members.length} {members.length === 1 ? "member" : "members"}
        </span>
      </Link>

      <EmptyState
        icon={RefreshCw}
        title="The weekly rotation hasn't started"
        body={
          missing > 0
            ? `Invite at least 3 people, then an admin can start it. ${missing} more to go.`
            : "Invite at least 3 people, then an admin can start it."
        }
        action={
          canManage(role) ? (
            <Link
              href={`/g/${group.id}/group/invites`}
              className={buttonVariants({ size: "lg", className: "h-12 w-full text-base" })}
            >
              Invite friends
            </Link>
          ) : undefined
        }
      />
    </>
  );
}
