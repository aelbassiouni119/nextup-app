/**
 * Notification kinds a person may switch off for push, grouped the way the settings screen
 * shows them. Anything not listed here (security notices such as a new hidden-gallery
 * device, or a photo removal request to an admin) is always pushed.
 */
export const KIND_GROUPS: { key: string; label: string; description: string; kinds: string[] }[] = [
  {
    key: "votes",
    label: "Votes and proposals",
    description: "New ideas, votes that need you, and their results.",
    kinds: [
      "proposal_submitted", "proposal_approved", "proposal_rejected", "volunteer_requested", "volunteer_result",
      "absence_requested", "absence_result", "event_change_requested", "event_change_result",
    ],
  },
  {
    key: "reminders",
    label: "Reminders",
    description: "Deadlines, votes about to close, upcoming activities, check-in.",
    kinds: ["proposal_deadline_soon", "vote_reminder", "event_reminder", "checkin_open"],
  },
  {
    key: "rotation",
    label: "Rotation and week changes",
    description: "Who organizes, swaps, open or missed weeks, the yearly recap.",
    kinds: ["organizer_selected", "rotation_changed", "swap_requested", "week_open", "week_missed", "suspended", "recap_available"],
  },
];

export const MUTABLE_KINDS = new Set(KIND_GROUPS.flatMap((group) => group.kinds));
