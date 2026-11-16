import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { formatCountdown, formatWhen, zonedParts } from "@/lib/format";
import { getGroupContext } from "@/server/data/group";
import { getNow, getWeek } from "@/server/data/loop";
import { ProposalForm } from "./proposal-form";

export const metadata: Metadata = { title: "Propose an activity" };

export default async function ProposePage({ params, searchParams }: PageProps<"/g/[groupId]/propose">) {
  const { groupId } = await params;
  const fromIdea = (await searchParams).from === "idea";
  const { me, group } = await getGroupContext(groupId);
  const [now, week] = await Promise.all([getNow(), getWeek(group.id, me.id)]);
  const { round, draft } = week;

  // Only the organizer of a week that is waiting for an idea belongs here.
  if (!round || round.organizer_id !== me.id || round.status !== "awaiting_proposal") {
    redirect(`/g/${group.id}/week`);
  }

  const start = draft?.starts_at ? zonedParts(new Date(draft.starts_at), group.timezone) : null;
  const end = draft?.ends_at ? zonedParts(new Date(draft.ends_at), group.timezone) : null;

  return (
    <>
      <PageHeader
        title={round.attempts > 0 ? "Another idea" : "Propose an activity"}
        subtitle={`Due ${formatWhen(new Date(round.proposal_deadline), group.timezone)} (in ${formatCountdown(
          new Date(round.proposal_deadline),
          now,
        )}). The group votes for ${group.voting_hours} hours.`}
        backHref={`/g/${group.id}/week`}
      />
      <ProposalForm
        groupId={group.id}
        roundId={round.id}
        userId={me.id}
        discardLocal={fromIdea}
        timezone={group.timezone}
        initial={{
          title: draft?.title ?? "",
          description: draft?.description ?? "",
          date: start?.date ?? "",
          startTime: start?.time ?? "",
          endTime: end?.time ?? "",
          location: draft?.location ?? "",
          mapUrl: draft?.map_url ?? "",
          eventUrl: draft?.event_url ?? "",
          cost: draft?.cost_per_person != null ? String(draft.cost_per_person) : "",
          currency: draft?.currency ?? group.currency,
          notes: draft?.notes ?? "",
          category: draft?.category ?? "",
        }}
      />
    </>
  );
}
