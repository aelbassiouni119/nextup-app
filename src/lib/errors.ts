export const DEFAULT_MESSAGE = "Something went wrong. Try again.";

/** What the person sees for each error code raised by the database functions and API routes. */
const MESSAGES: Record<string, string> = {
  forbidden: "You don't have permission to do that.",
  unauthenticated: "Sign in to continue.",
  invalid_input: "Some of that doesn't look right. Check the fields and try again.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  invite_invalid: "This invitation link isn't valid. Ask for a new one.",
  invite_revoked: "This invitation was revoked.",
  invite_expired: "This invitation has expired. Ask for a new one.",
  invite_used: "This invitation has already been used. Ask for a new one.",
  invite_wrong_email: "This invitation was sent to a different email address.",
  invalid_timezone: "Pick a timezone from the list.",
  owner_required: "A group always needs its owner. Transfer ownership first.",
  too_many_groups: "You've created a lot of groups today. Try again tomorrow.",
  not_a_member: "That person isn't in this group.",
  file_too_large: "That image is too large. The limit is 8 MB.",
  unsupported_image: "Use a JPEG, PNG or WebP image.",
  not_a_voter: "You're not one of the voters on this.",
  voting_closed: "This vote has already closed.",
  suspended: "You can't vote right now because a proposal deadline was missed.",
  too_few_members: "The rotation needs at least 3 members.",
  already_started: "The rotation is already running.",
  week_already_started: "That week has already started.",
  round_not_open: "This week isn't open for that any more.",
  already_organizer: "You're already organizing this week.",
  already_requested: "There's already a request waiting for an answer.",
  request_closed: "That request has already been answered.",
  event_started: "The event has already started.",
  event_not_started: "That's only possible once the event has started.",
  event_closed: "This event is already closed.",
  not_expected: "That person isn't on this event's list.",
  ballot_open: "A vote about this event is already running.",
  too_many_requests: "You've already asked three people this week.",
};

export function messageFor(code: string | null | undefined): string {
  return (code && MESSAGES[code]) || DEFAULT_MESSAGE;
}
