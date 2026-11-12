import { expect, test } from "vitest";
import { enrolmentDecision, relyingParty } from "@/server/vault/policy";

const now = new Date("2027-01-10T12:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const hoursAgo = (h: number) => minutesAgo(h * 60);

test("the first passkey needs a sign-in from the last 10 minutes", () => {
  expect(enrolmentDecision({ credentialCount: 0, signedInAt: minutesAgo(9), enrolment: null, now })).toBe("allowed");
  expect(enrolmentDecision({ credentialCount: 0, signedInAt: minutesAgo(11), enrolment: null, now })).toBe("needs_fresh_sign_in");
  expect(enrolmentDecision({ credentialCount: 0, signedInAt: null, enrolment: null, now })).toBe("needs_fresh_sign_in");
});

test("a further passkey needs a request first", () => {
  expect(enrolmentDecision({ credentialCount: 1, signedInAt: minutesAgo(1), enrolment: null, now })).toBe("needs_request");
});

test("a pending request waits 24 hours, then allows it", () => {
  const pending = (createdHoursAgo: number) => ({ status: "pending", availableAt: new Date(hoursAgo(createdHoursAgo).getTime() + 24 * 3_600_000) });
  expect(enrolmentDecision({ credentialCount: 1, signedInAt: minutesAgo(1), enrolment: pending(23), now })).toBe("waiting");
  expect(enrolmentDecision({ credentialCount: 1, signedInAt: minutesAgo(1), enrolment: pending(25), now })).toBe("allowed");
});

test("a request approved from another device allows it at once", () => {
  const approved = { status: "approved", availableAt: new Date(now.getTime() + 20 * 3_600_000) };
  expect(enrolmentDecision({ credentialCount: 2, signedInAt: minutesAgo(1), enrolment: approved, now })).toBe("allowed");
});

test("even with an approved request the sign-in must be fresh", () => {
  const approved = { status: "approved", availableAt: now };
  expect(enrolmentDecision({ credentialCount: 1, signedInAt: hoursAgo(2), enrolment: approved, now })).toBe("needs_fresh_sign_in");
});

test("removing every passkey does not bring back the easy first-device rule", () => {
  expect(enrolmentDecision({ credentialCount: 0, everEnrolled: true, signedInAt: minutesAgo(1), enrolment: null, now })).toBe("needs_request");
  const waited = { status: "pending", availableAt: hoursAgo(1) };
  expect(enrolmentDecision({ credentialCount: 0, everEnrolled: true, signedInAt: minutesAgo(1), enrolment: waited, now })).toBe("allowed");
});

test("a used or cancelled request counts as no request", () => {
  for (const status of ["used", "cancelled"]) {
    expect(enrolmentDecision({ credentialCount: 1, signedInAt: minutesAgo(1), enrolment: { status, availableAt: hoursAgo(30) }, now })).toBe("needs_request");
  }
});

test("the relying party comes from the app's address", () => {
  expect(relyingParty("http://localhost:3210")).toEqual({ id: "localhost", origin: "http://localhost:3210", name: "Next Up" });
  expect(relyingParty("https://nextup.example.com/")).toEqual({ id: "nextup.example.com", origin: "https://nextup.example.com", name: "Next Up" });
});

test("the sign-in is judged by real time even when the database clock has been moved", () => {
  const realNow = new Date("2026-11-12T10:00:00Z");
  const signedIn = new Date("2026-11-12T09:55:00Z");
  expect(enrolmentDecision({ credentialCount: 0, signedInAt: signedIn, enrolment: null, now, realNow })).toBe("allowed");
});
