import type { Metadata } from "next";
import { Avatar } from "@/components/avatar";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { getGroupContext } from "@/server/data/group";
import { MemberActions } from "./member-actions";

export const metadata: Metadata = { title: "Members" };

const ROLE_ORDER = { owner: 0, admin: 1, member: 2 } as const;

export default async function MembersPage({ params }: PageProps<"/g/[groupId]/group/members">) {
  const { groupId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const sorted = [...members].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);

  return (
    <>
      <PageHeader
        title="Members"
        subtitle={`${members.length} in ${group.name}`}
        backHref={`/g/${group.id}/group`}
      />
      <ul className="divide-y overflow-hidden rounded-card bg-card">
        {sorted.map((member) => {
          const isMe = member.profile.id === me.id;
          return (
            <li key={member.profile.id} className="flex min-h-16 items-center gap-3 px-5 py-3">
              <Avatar name={member.profile.display_name} id={member.profile.id} url={member.avatarUrl} size={44} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[16px] font-medium">
                  {member.profile.display_name}
                  {isMe && <span className="font-normal text-muted-foreground"> (you)</span>}
                </p>
                {member.profile.bio && (
                  <p className="truncate text-sm text-muted-foreground">{member.profile.bio}</p>
                )}
              </div>
              {member.role !== "member" && (
                <Badge variant={member.role === "owner" ? "default" : "secondary"} className="capitalize">
                  {member.role}
                </Badge>
              )}
              {!isMe && (
                <MemberActions
                  groupId={group.id}
                  myRole={role}
                  target={{ id: member.profile.id, name: member.profile.display_name, role: member.role }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
