import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar } from "@/components/avatar";
import { BallotBar } from "@/components/loop/ballot-bar";
import { ActivityDetails } from "@/components/loop/details";
import { RpcButton } from "@/components/loop/rpc-button";
import { VoteButtons } from "@/components/loop/vote-buttons";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { formatCountdown, formatWhen, zonedParts } from "@/lib/format";
import { canManage, type Member } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { getEvent, getNow } from "@/server/data/loop";
import { AbsenceForm } from "./absence-form";
import { CheckinPanel } from "@/components/checkin/checkin-panel";
import { createClient } from "@/lib/supabase/server";
import { AttendanceMarker } from "./attendance-marker";
import { ChangeDateForm, EditDetailsForm } from "./manage-forms";

export const metadata: Metadata = { title: "Event" };

const SECTIONS: { status: string; label: string }[] = [
  { status: "attended", label: "Attended" },
  { status: "expected", label: "Expected" },
  { status: "excused", label: "Excused" },
  { status: "missed", label: "Missed" },
  { status: "not_verified", label: "Not verified" },
];

export default async function EventPage({ params }: PageProps<"/g/[groupId]/events/[eventId]">) {
  const { groupId, eventId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const [now, data] = await Promise.all([getNow(), getEvent(group.id, eventId, me.id)]);
  if (!data) notFound();

  const { event, attendees, absences, eventBallot } = data;
  const base = `/g/${group.id}`;
  const member = (id: string | null) => members.find((m) => m.profile.id === id);
  const name = (id: string | null) => member(id)?.profile.display_name ?? "A former member";
  const started = new Date(event.starts_at) <= now;
  const upcoming = event.status === "upcoming";
  const manages = event.organizer_id === me.id || canManage(role);
  const mine = attendees.find((a) => a.user_id === me.id);
  const myPending = absences.find((a) => a.userId === me.id && a.status === "pending");
  const pending = absences.filter((a) => a.status === "pending" && a.ballot);
  const supabase = await createClient();
  const { data: liveCheckin } = await supabase
    .from("checkin_sessions")
    .select("id, expires_at")
    .eq("event_id", event.id)
    .is("ended_at", null)
    .maybeSingle();
  const checkinOpen = upcoming && !!liveCheckin && new Date(liveCheckin.expires_at) > now;
  const canStartCheckin = upcoming && new Date(event.starts_at).getTime() - now.getTime() <= 60 * 60_000;
  const checkinHref = `${base}/events/${event.id}/checkin`;

  const start = zonedParts(new Date(event.starts_at), group.timezone);
  const end = event.ends_at ? zonedParts(new Date(event.ends_at), group.timezone) : null;

  return (
    <>
      <PageHeader
        title={event.title}
        subtitle={
          event.status === "cancelled"
            ? "Cancelled by the group"
            : event.status === "completed"
              ? `Organized by ${name(event.organizer_id)}`
              : started
                ? `Happening now · organized by ${name(event.organizer_id)}`
                : `In ${formatCountdown(new Date(event.starts_at), now)} · organized by ${name(event.organizer_id)}`
        }
        backHref={base}
      />

      <section className="mb-4 rounded-card bg-card p-5">
        <ActivityDetails activity={event} timezone={group.timezone} />
        {event.status !== "cancelled" && (
          <a
            href={`/api/v1/events/${event.id}/ics`}
            className={buttonVariants({ variant: "outline", size: "lg", className: "mt-4 h-12 w-full text-base" })}
          >
            Add to calendar
          </a>
        )}
      </section>

      {event.status === "completed" && (
        <Link
          href={`${base}/memories/${event.id}`}
          className={buttonVariants({ size: "lg", className: "mb-4 h-12 w-full text-base" })}
        >
          Photos and memory
        </Link>
      )}

      {eventBallot && (
        <section className="mb-4 rounded-card bg-card p-5">
          <p className="text-sm font-medium text-muted-foreground">Group vote</p>
          <h2 className="mt-1 mb-3 text-lg font-semibold tracking-tight">
            {eventBallot.kind === "event_cancel"
              ? "Cancel this event?"
              : `Move it to ${formatWhen(new Date(eventBallot.payload.starts_at!), group.timezone)}?`}
          </h2>
          <BallotBar ballot={eventBallot} />
          <p className="mt-2 text-sm text-muted-foreground">
            Closes in {formatCountdown(new Date(eventBallot.closesAt), now)}.
          </p>
          {eventBallot.canVote && (
            <div className="mt-4">
              <VoteButtons ballotId={eventBallot.id} myVote={eventBallot.myVote} />
            </div>
          )}
        </section>
      )}

      {/* Check-in: the organizer runs it, everyone else scans or types the code. */}
      {manages && checkinOpen && (
        <Link href={checkinHref} className={buttonVariants({ size: "lg", className: "mb-4 h-12 w-full text-base" })}>
          Open check-in screen
        </Link>
      )}
      {manages && !checkinOpen && canStartCheckin && (
        <div className="mb-4">
          <RpcButton fn="start_checkin" args={{ p_event: event.id }} redirectTo={checkinHref}>
            Start check-in
          </RpcButton>
        </div>
      )}
      {checkinOpen && mine && mine.status !== "attended" && mine.status !== "excused" && (
        <section className="mb-4 rounded-card bg-card p-5" aria-labelledby="checkin-heading">
          <h2 id="checkin-heading" className="text-lg font-semibold tracking-tight">
            Check-in is open
          </h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            Scan the code on the organizer&apos;s phone, or type the six digits under it.
          </p>
          <CheckinPanel eventId={event.id} />
        </section>
      )}
      {checkinOpen && mine?.status === "attended" && (
        <p role="status" className="mb-4 rounded-card bg-success/10 p-5 text-[15px] font-medium text-success">
          You&apos;re checked in.
        </p>
      )}

      {/* Asking to be absent */}
      {upcoming && !started && mine?.status === "expected" && !myPending && (
        <section className="mb-4 rounded-card bg-card p-5">
          <h2 className="text-lg font-semibold tracking-tight">You&apos;re expected</h2>
          <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
            Can&apos;t make it? Tell the group why. They vote on whether to excuse you.
          </p>
          <AbsenceForm eventId={event.id} />
        </section>
      )}
      {mine?.status === "excused" && upcoming && (
        <p role="status" className="mb-4 rounded-card bg-card p-5 text-[15px]">
          You&apos;re excused from this one.
        </p>
      )}

      {pending.map((a) => (
        <section key={a.id} className="mb-4 rounded-card bg-card p-5">
          <p className="text-sm font-medium text-muted-foreground">Absence request</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">
            {a.userId === me.id ? "You asked to skip" : `${name(a.userId)} can't make it`}
          </h2>
          <p className="mt-1 mb-3 text-[15px] text-muted-foreground">&quot;{a.reason}&quot;</p>
          <BallotBar ballot={a.ballot!} />
          <p className="mt-2 text-sm text-muted-foreground">
            Closes in {formatCountdown(new Date(a.ballot!.closesAt), now)}.
          </p>
          {a.ballot!.canVote && (
            <div className="mt-4">
              <VoteButtons ballotId={a.ballot!.id} myVote={a.ballot!.myVote} yesLabel="Excuse" noLabel="Expect them" />
            </div>
          )}
        </section>
      ))}

      {/* Who is coming / who came */}
      {event.status !== "cancelled" && (
        <section className="mb-4 rounded-card bg-card p-5" aria-labelledby="people-heading">
          <h2 id="people-heading" className="mb-3 text-lg font-semibold tracking-tight">
            {event.status === "completed" ? "Who came" : "Who's coming"}
          </h2>
          {manages && started ? (
            <>
              <p className="mb-4 text-sm text-muted-foreground">
                Members check in with the code on your check-in screen. You can also mark people here by hand.
                {upcoming && " When you close the event, anyone left unmarked counts as missed."}
              </p>
              <AttendanceMarker
                eventId={event.id}
                people={attendees
                  .map((a) => ({ id: a.user_id, name: name(a.user_id), status: a.status }))
                  .sort((x, y) => x.name.localeCompare(y.name))}
              />
            </>
          ) : (
            <div className="space-y-4">
              {SECTIONS.map(({ status, label }) => {
                const people = attendees
                  .filter((a) => a.status === status)
                  .map((a) => member(a.user_id))
                  .filter((m): m is Member => !!m);
                if (people.length === 0) return null;
                return (
                  <div key={status}>
                    <h3 className="mb-2 text-sm font-medium text-muted-foreground">
                      {label} · {people.length}
                    </h3>
                    <ul className="flex flex-wrap gap-x-4 gap-y-2">
                      {people.map((m) => (
                        <li key={m.profile.id} className="flex items-center gap-2 text-[15px]">
                          <Avatar name={m.profile.display_name} id={m.profile.id} url={m.avatarUrl} size={28} />
                          {m.profile.display_name}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Organizer and admin controls */}
      {manages && upcoming && (
        <section className="mb-4 space-y-3 rounded-card bg-card p-5" aria-labelledby="manage-heading">
          <h2 id="manage-heading" className="text-lg font-semibold tracking-tight">
            Manage
          </h2>
          {started ? (
            <RpcButton
              fn="complete_event"
              args={{ p_event: event.id }}
              confirm={{
                title: "Close this event?",
                description:
                  "This finalises attendance. If you marked anyone as attended, everyone still unmarked counts as missed. You can still correct mistakes afterwards.",
                confirmLabel: "Close event",
              }}
            >
              Close event
            </RpcButton>
          ) : (
            <>
              <EditDetailsForm
                eventId={event.id}
                initial={{
                  location: event.location ?? "",
                  mapUrl: event.map_url ?? "",
                  eventUrl: event.event_url ?? "",
                  cost: event.cost_per_person != null ? String(event.cost_per_person) : "",
                  notes: event.notes ?? "",
                }}
              />
              {!eventBallot && (
                <>
                  <ChangeDateForm
                    eventId={event.id}
                    timezone={group.timezone}
                    initial={{ date: start.date, startTime: start.time, endTime: end?.time ?? "" }}
                  />
                  <RpcButton
                    fn="request_event_cancel"
                    args={{ p_event: event.id }}
                    variant="destructive"
                    confirm={{
                      title: "Ask the group to cancel?",
                      description: "Cancelling needs more than half of the group. A cancelled event counts against nobody.",
                      confirmLabel: "Start the vote",
                      destructive: true,
                    }}
                  >
                    Cancel event
                  </RpcButton>
                </>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
