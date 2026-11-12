import { expect, test } from "vitest";
import { DEFAULT_MESSAGE, messageFor } from "@/lib/errors";

const CODES = [
  "forbidden",
  "unauthenticated",
  "invalid_input",
  "rate_limited",
  "invite_invalid",
  "invite_revoked",
  "invite_expired",
  "invite_used",
  "invite_wrong_email",
  "invalid_timezone",
  "owner_required",
  "too_many_groups",
  "not_a_member",
  "file_too_large",
  "unsupported_image",
  "not_a_voter",
  "voting_closed",
  "suspended",
  "too_few_members",
  "already_started",
  "week_already_started",
  "round_not_open",
  "already_organizer",
  "already_requested",
  "request_closed",
  "event_started",
  "event_not_started",
  "event_closed",
  "not_expected",
  "ballot_open",
  "too_many_requests",
  "photo_too_large",
  "unsupported_photo",
  "busy",
  "checkin_invalid",
  "checkin_closed",
  "checkin_expired",
  "checkin_used",
  "delete_failed",
  "upload_failed",
  "move_failed",
  "not_found",
  "vault_locked",
  "not_enrolled",
  "needs_fresh_sign_in",
  "needs_request",
  "waiting",
  "challenge_expired",
  "passkey_rejected",
];

test("every application error code has its own message", () => {
  for (const code of CODES) {
    expect(messageFor(code), code).not.toBe(DEFAULT_MESSAGE);
  }
});

test("an unknown code or missing error falls back to the default message", () => {
  expect(messageFor("something_else")).toBe(DEFAULT_MESSAGE);
  expect(messageFor(undefined)).toBe(DEFAULT_MESSAGE);
});

test("the revoked-invitation message says so", () => {
  expect(messageFor("invite_revoked")).toBe("This invitation was revoked.");
});
