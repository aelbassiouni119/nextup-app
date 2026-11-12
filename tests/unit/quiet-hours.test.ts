import { expect, test } from "vitest";
import { checkJobSecret } from "@/server/push/secret";
import { inQuietHours } from "@/server/push/quiet-hours";

const zurich = (iso: string, quietStart: string | null, quietEnd: string | null) =>
  inQuietHours(new Date(iso), { quietStart, quietEnd, timezone: "Europe/Zurich" });

test("22:00 to 07:00 covers late evening and early morning in the person's timezone", () => {
  // Winter: Zurich is UTC+1.
  expect(zurich("2027-01-10T22:30:00Z", "22:00", "07:00")).toBe(true); // 23:30 local
  expect(zurich("2027-01-10T05:59:00Z", "22:00", "07:00")).toBe(true); // 06:59 local
  expect(zurich("2027-01-10T06:00:00Z", "22:00", "07:00")).toBe(false); // 07:00 local: over
  expect(zurich("2027-01-10T20:59:00Z", "22:00", "07:00")).toBe(false); // 21:59 local
  expect(zurich("2027-01-10T21:00:00Z", "22:00", "07:00")).toBe(true); // 22:00 local: starts
});

test("the same clock times shift with daylight saving", () => {
  expect(zurich("2027-07-10T20:30:00Z", "22:00", "07:00")).toBe(true); // 22:30 summer time
  expect(zurich("2027-07-10T05:30:00Z", "22:00", "07:00")).toBe(false); // 07:30 summer time
});

test("a daytime range covers only the hours inside it", () => {
  expect(zurich("2027-01-10T11:00:00Z", "09:00", "17:00")).toBe(true); // noon
  expect(zurich("2027-01-10T07:59:00Z", "09:00", "17:00")).toBe(false);
  expect(zurich("2027-01-10T16:00:00Z", "09:00", "17:00")).toBe(false); // 17:00
});

test("no times, or the same time twice, means no quiet hours", () => {
  expect(zurich("2027-01-10T02:00:00Z", null, null)).toBe(false);
  expect(zurich("2027-01-10T02:00:00Z", "22:00", null)).toBe(false);
  expect(zurich("2027-01-10T02:00:00Z", "08:00", "08:00")).toBe(false);
});

test("times stored with seconds work too", () => {
  expect(zurich("2027-01-10T22:30:00Z", "22:00:00", "07:00:00")).toBe(true);
});

test("the delivery endpoint's secret must match exactly", () => {
  expect(checkJobSecret("s3cret-value", "s3cret-value")).toBe(true);
  expect(checkJobSecret("s3cret-valuX", "s3cret-value")).toBe(false);
  expect(checkJobSecret("s3cret", "s3cret-value")).toBe(false);
  expect(checkJobSecret(null, "s3cret-value")).toBe(false);
  expect(checkJobSecret("", "")).toBe(false); // an unset secret never matches
  expect(checkJobSecret("anything", undefined)).toBe(false);
});
