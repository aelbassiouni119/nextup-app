import { expect, test } from "vitest";
import { groupSchema, inviteSchema, profileSchema, requestCodeSchema } from "@/lib/validation";

test("requestCodeSchema trims and lowercases the email", () => {
  const parsed = requestCodeSchema.parse({ email: "  A@Test.dev " });
  expect(parsed.email).toBe("a@test.dev");
});

test("requestCodeSchema rejects something that is not an email", () => {
  expect(requestCodeSchema.safeParse({ email: "nope" }).success).toBe(false);
});

const group = { name: "Crew", description: "", timezone: "Europe/Zurich", currency: "CHF" };

test("groupSchema rejects Europe/Zurihc and accepts Europe/Zurich", () => {
  expect(groupSchema.safeParse(group).success).toBe(true);
  expect(groupSchema.safeParse({ ...group, timezone: "Europe/Zurihc" }).success).toBe(false);
});

test("groupSchema rejects an empty name, a 61-character name and a lowercase currency", () => {
  expect(groupSchema.safeParse({ ...group, name: "   " }).success).toBe(false);
  expect(groupSchema.safeParse({ ...group, name: "x".repeat(61) }).success).toBe(false);
  expect(groupSchema.safeParse({ ...group, currency: "chf" }).success).toBe(false);
});

test("inviteSchema rejects 0 and 51 uses and an expiry of 5 hours", () => {
  const invite = { email: "", expiresHours: 168, maxUses: 1 };
  expect(inviteSchema.safeParse(invite).success).toBe(true);
  expect(inviteSchema.safeParse({ ...invite, maxUses: 0 }).success).toBe(false);
  expect(inviteSchema.safeParse({ ...invite, maxUses: 51 }).success).toBe(false);
  expect(inviteSchema.safeParse({ ...invite, expiresHours: 5 }).success).toBe(false);
});

test("inviteSchema turns a blank email into undefined and rejects a malformed one", () => {
  expect(inviteSchema.parse({ email: "  ", expiresHours: 24, maxUses: 1 }).email).toBeUndefined();
  expect(inviteSchema.safeParse({ email: "nope", expiresHours: 24, maxUses: 1 }).success).toBe(false);
});

test("profileSchema rejects an empty name and a 161-character bio", () => {
  expect(profileSchema.safeParse({ displayName: "Bea", bio: "" }).success).toBe(true);
  expect(profileSchema.safeParse({ displayName: " ", bio: "" }).success).toBe(false);
  expect(profileSchema.safeParse({ displayName: "Bea", bio: "x".repeat(161) }).success).toBe(false);
});
