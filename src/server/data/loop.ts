import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { BallotKind, BallotView, EventRow, Proposal, Round } from "@/lib/loop-types";

const PROPOSAL_COLUMNS =
  "id, round_id, author_id, attempt, status, title, description, starts_at, ends_at, location, map_url, event_url, cost_per_person, currency, notes, category, ballot_id";
const EVENT_COLUMNS =
  "id, group_id, round_id, organizer_id, title, description, starts_at, ends_at, location, map_url, event_url, cost_per_person, currency, notes, category, status";
const ROUND_COLUMNS =
  "id, group_id, week_start, starts_at, ends_at, organizer_id, original_organizer_id, status, proposal_deadline, claimed, attempts, miss_reason";

/**
 * The time the database is working with. Identical to the real time in production; during
 * local demos and tests the clock can be moved, and screens must agree with it.
 */
export const getNow = cache(async (): Promise<Date> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("app_now");
  return data ? new Date(data) : new Date();
});

/** Votes with tallies and what the signed-in person may do, keyed by ballot id. */
export async function loadBallots(ids: (string | null)[], meId: string): Promise<Map<string, BallotView>> {
  const wanted = ids.filter((id): id is string => !!id);
  const result = new Map<string, BallotView>();
  if (wanted.length === 0) return result;

  const supabase = await createClient();
  const [now, ballots, voters, votes, suspension] = await Promise.all([
    getNow(),
    supabase.from("ballots").select("id, group_id, kind, status, closes_at, threshold, payload").in("id", wanted),
    supabase.from("ballot_voters").select("ballot_id, user_id").in("ballot_id", wanted),
    supabase.from("ballot_votes").select("ballot_id, user_id, choice").in("ballot_id", wanted),
    supabase.from("member_suspensions").select("group_id, ends_at").eq("user_id", meId),
  ]);

  for (const ballot of ballots.data ?? []) {
    const snapshot = (voters.data ?? []).filter((v) => v.ballot_id === ballot.id);
    const cast = (votes.data ?? []).filter((v) => v.ballot_id === ballot.id);
    const suspended = (suspension.data ?? []).some(
      (s) => s.group_id === ballot.group_id && new Date(s.ends_at) > now,
    );
    const open = ballot.status === "open" && new Date(ballot.closes_at) > now;
    result.set(ballot.id, {
      id: ballot.id,
      kind: ballot.kind as BallotKind,
      status: ballot.status,
      closesAt: ballot.closes_at,
      threshold: ballot.threshold,
      voters: snapshot.length,
      yes: cast.filter((v) => v.choice).length,
      no: cast.filter((v) => !v.choice).length,
      votes: cast.map((v) => ({ userId: v.user_id, choice: v.choice })),
      myVote: cast.find((v) => v.user_id === meId)?.choice ?? null,
      canVote: open && !suspended && snapshot.some((v) => v.user_id === meId),
      payload: (ballot.payload ?? {}) as Record<string, string | null>,
    });
  }
  return result;
}

export type VolunteerRequestView = { id: string; userId: string; ballot: BallotView | undefined };
export type SwapRequestView = { id: string; fromUser: string; toUser: string };

/**
 * Everything about one week of the group: the latest one, or the round asked for.
 * (A vote can outlive its week, so last week's round must stay reachable.)
 */
export const getWeek = cache(async (groupId: string, meId: string, roundId?: string) => {
  const supabase = await createClient();

  const isUuid = !!roundId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roundId);
  const query = supabase.from("weekly_rounds").select(ROUND_COLUMNS).eq("group_id", groupId);
  const { data: roundRow } = await (isUuid
    ? query.eq("id", roundId)
    : query.order("week_start", { ascending: false }).limit(1)
  ).maybeSingle();
  const round = roundRow as Round | null;

  if (!round) {
    return { round: null, proposals: [] as Proposal[], current: null, draft: null, ballot: undefined, volunteers: [], swap: null, event: null };
  }

  const [proposalRows, volunteerRows, swapRow, eventRow] = await Promise.all([
    supabase.from("activity_proposals").select(PROPOSAL_COLUMNS).eq("round_id", round.id).order("created_at"),
    supabase.from("volunteer_requests").select("id, user_id, ballot_id").eq("round_id", round.id).eq("status", "pending").order("created_at"),
    supabase.from("organizer_swap_requests").select("id, from_user, to_user").eq("round_id", round.id).eq("status", "pending").maybeSingle(),
    supabase.from("events").select(EVENT_COLUMNS).eq("round_id", round.id).maybeSingle(),
  ]);

  const proposals = (proposalRows.data ?? []) as Proposal[];
  const current = proposals.find((p) => p.status === "voting") ?? proposals.find((p) => p.status === "approved") ?? null;
  const draft = proposals.find((p) => p.status === "draft" && p.author_id === meId) ?? null;

  const ballots = await loadBallots(
    [...proposals.map((p) => p.ballot_id), ...(volunteerRows.data ?? []).map((v) => v.ballot_id)],
    meId,
  );

  const volunteers: VolunteerRequestView[] = (volunteerRows.data ?? []).map((v) => ({
    id: v.id,
    userId: v.user_id,
    ballot: ballots.get(v.ballot_id),
  }));
  const swap: SwapRequestView | null = swapRow.data
    ? { id: swapRow.data.id, fromUser: swapRow.data.from_user, toUser: swapRow.data.to_user }
    : null;

  return {
    round,
    proposals,
    current,
    draft,
    ballot: current?.ballot_id ? ballots.get(current.ballot_id) : undefined,
    ballots,
    volunteers,
    swap,
    event: (eventRow.data ?? null) as EventRow | null,
  };
});

/** Earlier weeks whose idea is still being voted on, with that idea's title. */
export async function getOpenEarlierRounds(groupId: string, latestRoundId: string | undefined) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("activity_proposals")
    .select("round_id, title")
    .eq("group_id", groupId)
    .eq("status", "voting");
  return (data ?? []).filter((p) => p.round_id !== latestRoundId) as { round_id: string; title: string | null }[];
}

/** The next upcoming event of the group, with how many people are expected or excused. */
export async function getNextEvent(groupId: string) {
  const supabase = await createClient();
  const now = await getNow();
  const { data } = await supabase
    .from("events")
    .select(EVENT_COLUMNS)
    .eq("group_id", groupId)
    .eq("status", "upcoming")
    .gte("starts_at", new Date(now.getTime() - 12 * 3_600_000).toISOString())
    .order("starts_at")
    .limit(1)
    .maybeSingle();
  const event = data as EventRow | null;
  if (!event) return null;

  const [attendees, absences] = await Promise.all([
    supabase.from("event_attendees").select("status").eq("event_id", event.id),
    supabase.from("absence_requests").select("id").eq("event_id", event.id).eq("status", "pending"),
  ]);
  const statuses = (attendees.data ?? []).map((a) => a.status);
  return {
    event,
    expected: statuses.filter((s) => s === "expected").length,
    excused: statuses.filter((s) => s === "excused").length,
    pendingAbsences: absences.data?.length ?? 0,
  };
}

/** Until when the signed-in person cannot vote in this group, or null. */
export async function getMySuspension(groupId: string, meId: string): Promise<Date | null> {
  const supabase = await createClient();
  const now = await getNow();
  const { data } = await supabase
    .from("member_suspensions")
    .select("ends_at")
    .eq("group_id", groupId)
    .eq("user_id", meId)
    .order("ends_at", { ascending: false })
    .limit(1);
  const until = data?.[0] ? new Date(data[0].ends_at) : null;
  return until && until > now ? until : null;
}

export { EVENT_COLUMNS, PROPOSAL_COLUMNS, ROUND_COLUMNS };

export type AbsenceView = {
  id: string;
  userId: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "void";
  ballot: BallotView | undefined;
};

/** One event with its attendee list, absence requests and any open vote about the event itself. */
export async function getEvent(groupId: string, eventId: string, meId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("events").select(EVENT_COLUMNS).eq("id", eventId).eq("group_id", groupId).maybeSingle();
  const event = data as EventRow | null;
  if (!event) return null;

  const [attendeeRows, absenceRows, eventBallots] = await Promise.all([
    supabase.from("event_attendees").select("user_id, status, method").eq("event_id", eventId),
    supabase.from("absence_requests").select("id, user_id, reason, status, ballot_id").eq("event_id", eventId).order("created_at"),
    supabase.from("ballots").select("id").eq("subject_id", eventId).in("kind", ["event_change", "event_cancel"]).eq("status", "open"),
  ]);

  const ballots = await loadBallots(
    [...(absenceRows.data ?? []).map((a) => a.ballot_id), ...(eventBallots.data ?? []).map((b) => b.id)],
    meId,
  );

  return {
    event,
    attendees: (attendeeRows.data ?? []) as { user_id: string; status: string; method: string | null }[],
    absences: (absenceRows.data ?? []).map(
      (a): AbsenceView => ({ id: a.id, userId: a.user_id, reason: a.reason, status: a.status, ballot: ballots.get(a.ballot_id) }),
    ),
    eventBallot: eventBallots.data?.[0] ? ballots.get(eventBallots.data[0].id) : undefined,
  };
}
