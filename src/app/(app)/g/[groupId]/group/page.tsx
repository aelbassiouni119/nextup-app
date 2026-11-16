import { DevMemberSwitch } from "@/components/dev-member-switch";
import { devCodesEnabled } from "@/server/auth/dev-code";
import { ChartNoAxesColumn, ChevronRight, Flag, ListChecks, Mail, RefreshCw, Settings, Users, type LucideIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { LeaveGroupButton } from "./leave-group-button";

export const metadata: Metadata = { title: "Group" };

function Row({ href, icon: Icon, label, detail }: { href: string; icon: LucideIcon; label: string; detail?: string }) {
  return (
    <li>
      <Link href={href} className="flex min-h-14 items-center gap-3 px-5 py-3 active:bg-muted">
        <Icon className="size-5 text-muted-foreground" aria-hidden />
        <span className="flex-1 text-[16px] font-medium">{label}</span>
        {detail && <span className="text-[15px] text-muted-foreground">{detail}</span>}
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  );
}

export default async function GroupPage({ params }: PageProps<"/g/[groupId]/group">) {
  const { groupId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const base = `/g/${group.id}/group`;
  const created = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: group.timezone }).format(
    new Date(group.created_at),
  );

  return (
    <>
      <PageHeader title={group.name} subtitle={group.description ?? undefined} />

      <ul className="mb-4 divide-y overflow-hidden rounded-card bg-card">
        <Row href={`${base}/members`} icon={Users} label="Members" detail={String(members.length)} />
        <Row href={`${base}/stats`} icon={ChartNoAxesColumn} label="Stats" />
        <Row href={`${base}/attendance`} icon={ListChecks} label="My attendance" />
        <Row href={`/g/${group.id}/rotation`} icon={RefreshCw} label="Rotation" />
        {canManage(role) && <Row href={`${base}/invites`} icon={Mail} label="Invitations" />}
        {canManage(role) && <Row href={`${base}/reports`} icon={Flag} label="Photo removal requests" />}
        {canManage(role) && <Row href={`${base}/settings`} icon={Settings} label="Settings" />}
      </ul>

      <dl className="mb-8 divide-y rounded-card bg-card px-5 text-[15px]">
        {[
          ["Your role", role[0].toUpperCase() + role.slice(1)],
          ["Timezone", group.timezone.replaceAll("_", " ")],
          ["Currency", group.currency],
          ["Created", created],
        ].map(([term, value]) => (
          <div key={term} className="flex min-h-12 items-center justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      {devCodesEnabled() && (
        <DevMemberSwitch
          currentEmail={me.email}
          members={members.map((m) => ({ name: m.profile.display_name, email: m.profile.email }))}
        />
      )}

      <LeaveGroupButton
        groupId={group.id}
        groupName={group.name}
        isOwner={role === "owner"}
        isOnlyMember={members.length === 1}
      />
    </>
  );
}
