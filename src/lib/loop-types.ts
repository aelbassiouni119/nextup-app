/** Shapes of the weekly-loop data as the screens use it. */

export type RoundStatus = "awaiting_proposal" | "voting" | "approved" | "abandoned" | "missed";

export type Round = {
  id: string;
  group_id: string;
  week_start: string;
  starts_at: string;
  ends_at: string;
  organizer_id: string | null;
  original_organizer_id: string | null;
  status: RoundStatus;
  proposal_deadline: string;
  claimed: boolean;
  attempts: number;
  miss_reason: "organizer_failed" | "all_rejected" | "unclaimed" | null;
};

export type ProposalStatus = "draft" | "voting" | "rejected" | "approved" | "cancelled";

export type Proposal = {
  id: string;
  round_id: string;
  author_id: string | null;
  attempt: number | null;
  status: ProposalStatus;
  title: string | null;
  description: string | null;
  starts_at: string | null;
  ends_at: string | null;
  location: string | null;
  map_url: string | null;
  event_url: string | null;
  cost_per_person: number | null;
  currency: string | null;
  notes: string | null;
  category: string | null;
  ballot_id: string | null;
};

export type BallotKind = "proposal" | "volunteer" | "absence" | "event_change" | "event_cancel";

/** One vote as a screen shows it, including what the signed-in person may do. */
export type BallotView = {
  id: string;
  kind: BallotKind;
  status: "open" | "passed" | "failed" | "cancelled";
  closesAt: string;
  threshold: number;
  voters: number;
  yes: number;
  no: number;
  /** Who voted what. Votes are not secret inside a group. */
  votes: { userId: string; choice: boolean }[];
  myVote: boolean | null;
  canVote: boolean;
  payload: Record<string, string | null>;
};

export type EventStatus = "upcoming" | "completed" | "cancelled";

export type EventRow = {
  id: string;
  group_id: string;
  round_id: string;
  organizer_id: string | null;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  map_url: string | null;
  event_url: string | null;
  cost_per_person: number | null;
  currency: string | null;
  notes: string | null;
  category: string | null;
  status: EventStatus;
};

export type AttendeeStatus = "expected" | "excused" | "attended" | "missed" | "not_verified";

/** What the dashboard says about the current week. */
export type LoopState =
  | "not_started"
  | "between_weeks"
  | "waiting_for_proposal"
  | "proposal_rejected"
  | "voting_open"
  | "approved"
  | "open_for_volunteers"
  | "missed";

export function loopStateOf(round: Round | null, loopStarted: boolean): LoopState {
  if (!loopStarted) return "not_started";
  if (!round) return "between_weeks";
  switch (round.status) {
    case "awaiting_proposal":
      return round.attempts > 0 ? "proposal_rejected" : "waiting_for_proposal";
    case "voting":
      return "voting_open";
    case "approved":
      return "approved";
    case "abandoned":
      return "open_for_volunteers";
    case "missed":
      return "missed";
  }
}

/** A link that opens an address in the phone's maps app. No mapping service account needed. */
export function mapsHref(event: { location: string | null; map_url: string | null }): string | null {
  if (event.map_url) return event.map_url;
  if (event.location) return `https://maps.apple.com/?q=${encodeURIComponent(event.location)}`;
  return null;
}
