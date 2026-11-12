import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { getEvent } from "@/server/data/loop";
import { CheckinBoard } from "./checkin-board";

export const metadata: Metadata = { title: "Check-in" };

export default async function CheckinPage({ params }: PageProps<"/g/[groupId]/events/[eventId]/checkin">) {
  const { groupId, eventId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const data = await getEvent(group.id, eventId, me.id);
  if (!data) notFound();
  const back = `/g/${group.id}/events/${data.event.id}`;
  if (data.event.organizer_id !== me.id && !canManage(role)) redirect(back);

  const supabase = await createClient();
  const { data: session } = await supabase
    .from("checkin_sessions")
    .select("id")
    .eq("event_id", data.event.id)
    .is("ended_at", null)
    .maybeSingle();
  if (!session) redirect(back);

  return (
    <>
      <PageHeader title="Check-in" subtitle={data.event.title} backHref={back} />
      <CheckinBoard
        sessionId={session.id}
        eventHref={back}
        people={data.attendees
          .map((a) => ({
            id: a.user_id,
            name: members.find((m) => m.profile.id === a.user_id)?.profile.display_name ?? "A former member",
            status: a.status,
          }))
          .sort((x, y) => x.name.localeCompare(y.name))}
      />
    </>
  );
}
