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
