import { CalendarOff } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { BallotBar } from "@/components/loop/ballot-bar";
import { ActivityDetails } from "@/components/loop/details";
import { RpcButton } from "@/components/loop/rpc-button";
import { VoteButtons } from "@/components/loop/vote-buttons";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { formatCountdown, formatDay, formatWhen } from "@/lib/format";
import type { BallotView } from "@/lib/loop-types";
import { canManage, type Member } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { getNow, getWeek } from "@/server/data/loop";
import { SwapForm } from "./swap-form";

export const metadata: Metadata = { title: "This week" };

/** Small avatars of who voted Yes and who voted No. */
function Voters({ ballot, members }: { ballot: BallotView; members: Member[] }) {
  const group = (choice: boolean) =>
    ballot.votes
      .filter((v) => v.choice === choice)
      .map((v) => members.find((m) => m.profile.id === v.userId))
      .filter((m): m is Member => !!m);

  return (
    <dl className="mt-3 space-y-2 text-sm">
      {([["Yes", true], ["No", false]] as const).map(([label, choice]) => {
        const people = group(choice);
        if (people.length === 0) return null;
        return (
          <div key={label} className="flex items-center gap-2">
            <dt className="w-8 text-muted-foreground">{label}</dt>
            <dd className="flex flex-wrap gap-1">
              {people.map((m) => (
                <span key={m.profile.id} title={m.profile.display_name}>
                  <Avatar name={m.profile.display_name} id={m.profile.id} url={m.avatarUrl} size={26} />
                  <span className="sr-only">{m.profile.display_name}</span>
                </span>
              ))}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export default async function WeekPage({ params, searchParams }: PageProps<"/g/[groupId]/week">) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { me, group, role, members } = await getGroupContext(groupId);
  // ?round=<id> opens an earlier week, for a vote that is still running after its week ended.
  const requested = typeof query.round === "string" ? query.round : undefined;
  const [now, week] = await Promise.all([getNow(), getWeek(group.id, me.id, requested)]);
  const { round, proposals, current, ballot, volunteers, swap, event, ballots } = week;
  const base = `/g/${group.id}`;
  const name = (id: string | null | undefined) =>
    members.find((m) => m.profile.id === id)?.profile.display_name ?? "Someone";

  if (!round) {
    return (
      <>
        <PageHeader title="This week" backHref={base} />
        <EmptyState
          icon={CalendarOff}
          title="No week running yet"
          body="After the rotation starts, Next Up picks the first organizer at the start of the following week."
        />
      </>
    );
  }

  const iOrganize = round.organizer_id === me.id;
  const awaiting = round.status === "awaiting_proposal";
  const replaceable = awaiting || round.status === "voting";
  const rejected = proposals.filter((p) => p.status === "rejected" || p.status === "cancelled");
  const myRequest = volunteers.find((v) => v.userId === me.id);
  const weekIsOver = new Date(round.ends_at) <= now;
  const closes = (iso: string) => `in ${formatCountdown(new Date(iso), now)}`;

  return (
    <>
      <PageHeader
        title={requested && weekIsOver ? "Earlier week" : "This week"}
        subtitle={`Week of ${formatDay(new Date(round.starts_at), group.timezone)} · ${
          round.organizer_id ? `${iOrganize ? "You organize" : `${name(round.organizer_id)} organizes`}` : "Open for anyone"
        }`}
        backHref={base}
      />

      {current && (
        <section className="mb-4 rounded-card bg-card p-5">
          <p className="text-sm font-medium text-muted-foreground">
            {current.status === "approved" ? "Approved" : `Idea ${current.attempt ?? ""} · voting`}
          </p>
          <h2 className="mt-1 mb-3 text-[22px] font-semibold tracking-tight">{current.title}</h2>
          <ActivityDetails activity={current} timezone={group.timezone} />

          {ballot && (
            <div className="mt-5 border-t pt-5">
              <BallotBar ballot={ballot} />
              <Voters ballot={ballot} members={members} />
              {ballot.status === "open" && (
                <p className="mt-2 text-sm text-muted-foreground">
                  Voting closes {closes(ballot.closesAt)}. Not voting counts against it.
                </p>
              )}
              {ballot.canVote && (
                <div className="mt-4">
                  <VoteButtons
                    ballotId={ballot.id}
                    myVote={ballot.myVote}
                    yesLabel="Yes, I'm in favor"
                    noLabel="No, not this one"
                  />
                </div>
              )}
            </div>
          )}

          {event && (
            <Link href={`${base}/events/${event.id}`} className={buttonVariants({ size: "lg", className: "mt-5 h-12 w-full text-base" })}>
              Open the event
            </Link>
          )}
        </section>
      )}

      {awaiting && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">
            {iOrganize
              ? round.attempts > 0
                ? "The group voted that idea down. Propose another one."
                : "Your idea is due"
              : `Waiting for ${name(round.organizer_id)}'s idea`}
          </h2>
          <p className="mt-1 text-[15px] text-muted-foreground">
            {formatWhen(new Date(round.proposal_deadline), group.timezone)} ({closes(round.proposal_deadline)}).
            {iOrganize && !round.claimed && " If you miss it, you can't vote for a while."}
          </p>
          {iOrganize && (
            <Link href={`${base}/propose`} className={buttonVariants({ size: "lg", className: "mt-4 h-12 w-full text-base" })}>
              {week.draft ? "Continue your draft" : "Propose an activity"}
            </Link>
          )}
        </section>
      )}

      {round.status === "abandoned" && !weekIsOver && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">This week is open</h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            Anyone can take it. You&apos;d have 24 hours to propose something, and no penalty if it doesn&apos;t
            work out.
          </p>
          <RpcButton fn="claim_round" args={{ p_round: round.id }} redirectTo={`${base}/propose`}>
            Take this week
          </RpcButton>
        </section>
      )}

      {round.status === "missed" && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">No activity this week</h2>
          <p className="mt-1 text-[15px] text-muted-foreground">
            {round.miss_reason === "all_rejected"
              ? "None of the ideas got more than half of the group."
              : round.miss_reason === "organizer_failed"
                ? "Nobody proposed an idea in time and nobody took the week."
                : "Nobody took the week."}
          </p>
        </section>
      )}

      {/* Volunteers: anyone may ask to take over while the week is undecided. */}
      {volunteers.map((v) =>
        v.ballot ? (
          <section key={v.id} className="mb-4 rounded-card bg-card p-5">
            <p className="text-sm font-medium text-muted-foreground">Volunteer</p>
            <h2 className="mt-1 mb-3 text-lg font-semibold tracking-tight">
              {v.userId === me.id ? "You want" : `${name(v.userId)} wants`} to organize this week
            </h2>
            <BallotBar ballot={v.ballot} />
            <Voters ballot={v.ballot} members={members} />
            <p className="mt-2 text-sm text-muted-foreground">Closes {closes(v.ballot.closesAt)}.</p>
            {v.ballot.canVote && (
              <div className="mt-4">
                <VoteButtons ballotId={v.ballot.id} myVote={v.ballot.myVote} />
              </div>
            )}
          </section>
        ) : null,
      )}

      {replaceable && !iOrganize && !myRequest && !weekIsOver && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">Feeling inspired?</h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            Ask to organize this week instead. If more than half of the group agrees, it&apos;s yours.{" "}
            {name(round.organizer_id)} keeps their turn for later.
          </p>
          <RpcButton
            fn="request_volunteer"
            args={{ p_round: round.id }}
            variant="outline"
            confirm={{
              title: "Organize this week instead?",
              description: "The group votes on it. If it passes, you organize this week and the proposal deadline applies to you.",
              confirmLabel: "Ask the group",
            }}
          >
            Let me organize this week
          </RpcButton>
        </section>
      )}

      {/* Swap: the organizer may hand the week to someone who agrees. */}
      {swap && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">
            {swap.toUser === me.id
              ? `${name(swap.fromUser)} asks you to take this week`
              : `${name(swap.fromUser)} asked ${name(swap.toUser)} to swap`}
          </h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            {swap.toUser === me.id
              ? "If you accept, you organize this week and they keep their turn for later."
              : "Waiting for an answer."}
          </p>
          {swap.toUser === me.id && (
            <div className="flex gap-3">
              <RpcButton fn="respond_swap" args={{ p_request: swap.id, p_accept: true }}>
                Accept
              </RpcButton>
              <RpcButton fn="respond_swap" args={{ p_request: swap.id, p_accept: false }} variant="outline">
                Decline
              </RpcButton>
            </div>
          )}
          {swap.fromUser === me.id && (
            <RpcButton fn="cancel_swap" args={{ p_request: swap.id }} variant="outline">
              Withdraw the request
            </RpcButton>
          )}
        </section>
      )}

      {awaiting && iOrganize && !swap && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">Can&apos;t do it this week?</h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            Ask someone to swap. If they accept, they organize now and you keep your turn for later.
          </p>
          <SwapForm
            roundId={round.id}
            members={members.filter((m) => m.profile.id !== me.id).map((m) => ({ id: m.profile.id, name: m.profile.display_name }))}
          />
        </section>
      )}

      {canManage(role) && (awaiting || round.status === "abandoned") && !weekIsOver && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">Set the organizer</h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            For exceptional situations. Next Up logs the change and tells everyone.
          </p>
          <SwapForm
            roundId={round.id}
            adminOverride
            members={members
              .filter((m) => m.profile.id !== round.organizer_id)
              .map((m) => ({ id: m.profile.id, name: m.profile.display_name }))}
          />
        </section>
      )}

      {rejected.length > 0 && (
        <section aria-labelledby="rejected-heading" className="mt-8">
          <h2 id="rejected-heading" className="mb-3 px-1 text-lg font-semibold tracking-tight text-muted-foreground">
            Rejected ideas
          </h2>
          <ul className="divide-y overflow-hidden rounded-card bg-card/60">
            {rejected.map((p) => {
              const b = p.ballot_id ? ballots?.get(p.ballot_id) : undefined;
              return (
                <li key={p.id} className="px-5 py-3 text-muted-foreground">
                  <p className="text-[16px] font-medium line-through decoration-1">{p.title}</p>
                  <p className="text-sm">
                    {p.status === "cancelled"
                      ? "Withdrawn when the organizer changed"
                      : b
                        ? `${b.yes} Yes of ${b.threshold} needed · ${b.no} No`
                        : "Not approved"}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
