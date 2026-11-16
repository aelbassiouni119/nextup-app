import { CalendarCheck, ChevronRight, RefreshCw, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { BallotBar } from "@/components/loop/ballot-bar";
import { OrganizerCard } from "@/components/loop/organizer-card";
import { RpcButton } from "@/components/loop/rpc-button";
import { VoteButtons } from "@/components/loop/vote-buttons";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { formatCountdown, formatDay, formatWhen } from "@/lib/format";
import { loopStateOf } from "@/lib/loop-types";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { getMySuspension, getNextEvent, getNow, getOpenEarlierRounds, getWeek } from "@/server/data/loop";
import { listMemories } from "@/server/data/media";

export const metadata: Metadata = { title: "Home" };

const MIN_MEMBERS_TO_START = 3;
const primaryLink = buttonVariants({ size: "lg", className: "h-12 w-full text-base" });

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`mb-4 rounded-card bg-card p-5 ${className}`}>{children}</section>;
}

export default async function GroupHome({ params }: PageProps<"/g/[groupId]">) {
  const { groupId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const base = `/g/${group.id}`;

  if (!group.loop_started_at) {
    const missing = Math.max(0, MIN_MEMBERS_TO_START - members.length);
    return (
      <>
        <PageHeader title={group.name} subtitle={group.description ?? undefined} />
        <EmptyState
          icon={RefreshCw}
          title="The weekly rotation hasn't started"
          body={
            missing > 0
              ? `Invite at least 3 people, then an admin can start it. ${missing} more to go.`
              : canManage(role)
                ? "Everyone's here? Start it, and Next Up picks the first organizer next Monday."
                : "Waiting for an admin to start it."
          }
          action={
            !canManage(role) ? undefined : missing > 0 ? (
              <Link href={`${base}/group/invites`} className={primaryLink}>
                Invite friends
              </Link>
            ) : (
              <RpcButton
                fn="start_loop"
                args={{ p_group: group.id }}
                confirm={{
                  title: "Start the weekly rotation?",
                  description:
                    "From next week on, Next Up picks one member every week to propose an activity. Whoever misses the deadline can't vote for a while.",
                  confirmLabel: "Start",
                }}
              >
                Start the weekly rotation
              </RpcButton>
            )
          }
        />
      </>
    );
  }

  const [now, week, next, suspendedUntil, memories] = await Promise.all([
    getNow(),
    getWeek(group.id, me.id),
    getNextEvent(group.id),
    getMySuspension(group.id, me.id),
    listMemories(group.id),
  ]);
  const recent = memories.slice(0, 3);
  const { round, current, ballot, volunteers, draft } = week;
  const earlier = await getOpenEarlierRounds(group.id, round?.id);
  const state = loopStateOf(round, true);
  const member = (id: string | null | undefined) => members.find((m) => m.profile.id === id);
  const organizer = member(round?.organizer_id);
  const iOrganize = !!round && round.organizer_id === me.id;
  const replaced =
    round && round.organizer_id && round.original_organizer_id !== round.organizer_id
      ? member(round.original_organizer_id)
      : undefined;
  const myVolunteerRequest = volunteers.find((v) => v.userId === me.id);
  const weekIsOver = !!round && new Date(round.ends_at) <= now;
  const until = (iso: string) =>
    `${formatWhen(new Date(iso), group.timezone)} (in ${formatCountdown(new Date(iso), now)})`;

  return (
    <>
      <PageHeader title={group.name} />

      {suspendedUntil && (
        <div role="status" className="mb-4 flex gap-3 rounded-card bg-destructive/10 p-4 text-[15px] text-destructive">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            You can&apos;t vote until {formatDay(suspendedUntil, group.timezone)} because a proposal deadline was
            missed.
          </p>
        </div>
      )}

      {earlier.map((open) => (
        <Link
          key={open.round_id}
          href={`${base}/week?round=${open.round_id}`}
          className="mb-4 block rounded-card bg-card p-5 active:bg-muted"
        >
          <p className="text-sm font-medium text-muted-foreground">Still voting from an earlier week</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">{open.title ?? "An idea"}</h2>
          <p className="mt-1 text-[15px] font-medium text-primary">Open the vote</p>
        </Link>
      ))}

      {round ? (
        <OrganizerCard organizer={organizer} replaced={replaced} isMe={iOrganize} />
      ) : (
        <Card>
          <h2 className="text-lg font-semibold tracking-tight">The rotation is on</h2>
          <p className="mt-1 text-[15px] text-muted-foreground">
            Next Up picks the first organizer at the start of next week.
          </p>
        </Card>
      )}

      {round && (
        <Card>
          {(state === "waiting_for_proposal" || state === "proposal_rejected") && (
            <>
              <p className="text-sm font-medium text-muted-foreground">
                {state === "proposal_rejected" ? "Proposal rejected" : "Waiting for a proposal"}
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">
                {iOrganize
                  ? state === "proposal_rejected"
                    ? "The group voted that idea down. Propose another one."
                    : "It's your turn to propose"
                  : `Waiting for ${organizer?.profile.display_name ?? "the organizer"}'s idea`}
              </h2>
              <p className="mt-1 text-[15px] text-muted-foreground">Due {until(round.proposal_deadline)}.</p>
              <div className="mt-4 space-y-2">
                {iOrganize ? (
                  <Link href={`${base}/propose`} className={primaryLink}>
                    {draft ? "Continue your draft" : "Propose an activity"}
                  </Link>
                ) : weekIsOver ? null : myVolunteerRequest ? (
                  <Link href={`${base}/week`} className={buttonVariants({ variant: "outline", size: "lg", className: "h-12 w-full text-base" })}>
                    The group is voting on your request
                  </Link>
                ) : (
                  <RpcButton
                    fn="request_volunteer"
                    args={{ p_round: round.id }}
                    variant="outline"
                    confirm={{
                      title: "Organize this week instead?",
                      description:
                        "The group votes on it. If more than half say Yes, you organize this week and the proposal deadline applies to you.",
                      confirmLabel: "Ask the group",
                    }}
                  >
                    Let me organize this week
                  </RpcButton>
                )}
              </div>
            </>
          )}

          {state === "voting_open" && current && ballot && (
            <>
              <p className="text-sm font-medium text-muted-foreground">Voting open</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">{current.title}</h2>
              {current.starts_at && (
                <p className="mt-1 text-[15px] text-muted-foreground">
                  {formatWhen(new Date(current.starts_at), group.timezone)}
                  {current.location && ` · ${current.location}`}
                </p>
              )}
              <div className="mt-4">
                <BallotBar ballot={ballot} />
              </div>
              <p className="mt-2 text-sm text-muted-foreground">Closes {until(ballot.closesAt)}.</p>
              {ballot.canVote ? (
                <div className="mt-4">
                  <VoteButtons ballotId={ballot.id} myVote={ballot.myVote} yesLabel="Yes" noLabel="No" />
                </div>
              ) : (
                <Link href={`${base}/week`} className={`${primaryLink} mt-4`}>
                  See the vote
                </Link>
              )}
            </>
          )}

          {state === "approved" && (
            <>
              <p className="text-sm font-medium text-success">Activity approved</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">{current?.title ?? "This week is set"}</h2>
              <p className="mt-1 text-[15px] text-muted-foreground">Everyone is expected. Details below.</p>
            </>
          )}

          {state === "open_for_volunteers" && (
            <>
              <p className="text-sm font-medium text-muted-foreground">Open for volunteers</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">This week is open</h2>
              <p className="mt-1 text-[15px] text-muted-foreground">
                {weekIsOver
                  ? "Nobody took it in time."
                  : "Anyone can take it. You'd have 24 hours to propose something, and no penalty if it doesn't work out."}
              </p>
              {!weekIsOver && (
                <div className="mt-4">
                  <RpcButton fn="claim_round" args={{ p_round: round.id }} redirectTo={`${base}/propose`}>
                    Take this week
                  </RpcButton>
                </div>
              )}
            </>
          )}

          {state === "missed" && (
            <>
              <p className="text-sm font-medium text-muted-foreground">No activity this week</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">
                {round.miss_reason === "all_rejected" ? "No idea got enough votes" : "Nobody proposed anything"}
              </h2>
              <p className="mt-1 text-[15px] text-muted-foreground">Next Up picks a new organizer next week.</p>
            </>
          )}

          <Link
            href={`${base}/week`}
            className="mt-4 flex h-11 items-center justify-between border-t pt-3 text-[15px] font-medium text-primary"
          >
            This week in detail
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </Card>
      )}

      {volunteers
        .filter((v) => v.userId !== me.id && v.ballot)
        .map((v) => (
          <Card key={v.id}>
            <p className="text-sm font-medium text-muted-foreground">Volunteer</p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight">
              {member(v.userId)?.profile.display_name ?? "Someone"} wants to organize this week
            </h2>
            <div className="mt-3">
              <BallotBar ballot={v.ballot!} />
            </div>
            <Link href={`${base}/week`} className={buttonVariants({ variant: "outline", size: "lg", className: "mt-4 h-12 w-full text-base" })}>
              {v.ballot!.canVote && v.ballot!.myVote === null ? "Vote" : "See the vote"}
            </Link>
          </Card>
        ))}

      {next && (
        <Link href={`${base}/events/${next.event.id}`} className="mb-4 block rounded-card bg-card p-5 active:bg-muted">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <CalendarCheck className="size-4" aria-hidden />
            Next up · in {formatCountdown(new Date(next.event.starts_at), now)}
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">{next.event.title}</h2>
          <p className="mt-1 text-[15px] text-muted-foreground">
            {formatWhen(new Date(next.event.starts_at), group.timezone)}
            {next.event.location && ` · ${next.event.location}`}
          </p>
          <p className="mt-3 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{next.expected} expected</span>
            {next.excused > 0 && ` · ${next.excused} excused`}
            {next.pendingAbsences > 0 && ` · ${next.pendingAbsences} asking to skip`}
          </p>
        </Link>
      )}

      {recent.length > 0 && (
        <section aria-labelledby="recent-memories" className="mt-8 mb-6">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 id="recent-memories" className="text-xl font-semibold tracking-tight">
              Recent memories
            </h2>
            <Link href={`${base}/memories`} className="flex h-11 items-center gap-0.5 text-[15px] font-medium text-primary">
              All
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </div>
          <ul className="grid grid-cols-3 gap-3">
            {recent.map((memory) => (
              <li key={memory.eventId} className="min-w-0">
                <Link href={`${base}/memories/${memory.eventId}`} className="block active:opacity-90">
                  <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-muted">
                    {memory.coverUrl && (
                      // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived link
                      <img src={memory.coverUrl} alt="" className="size-full object-cover" loading="lazy" />
                    )}
                    <span className="absolute bottom-2 left-2 rounded-md bg-card/90 px-1.5 py-0.5 text-xs font-medium">
                      {formatDay(new Date(memory.startsAt), group.timezone)}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-[15px] leading-snug font-semibold">{memory.title}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Link
        href={`${base}/rotation`}
        className="flex min-h-14 items-center justify-between rounded-card bg-card px-5 py-3 text-[16px] font-medium active:bg-muted"
      >
        Rotation and history
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </>
  );
}
