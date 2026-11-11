import { expect, test } from "vitest";
import { formatCountdown, formatMoney, formatWhen, linkLabel, zonedParts, zonedTimeToUtc } from "@/lib/format";

const from = new Date("2027-01-04T08:00:00Z");
const after = (ms: number) => new Date(from.getTime() + ms);
const MIN = 60_000;
const HOUR = 60 * MIN;

test("countdown uses the largest sensible unit", () => {
  expect(formatCountdown(after(59_000), from)).toBe("now");
  expect(formatCountdown(after(-5 * MIN), from)).toBe("now");
  expect(formatCountdown(after(MIN), from)).toBe("1 minute");
  expect(formatCountdown(after(59 * MIN), from)).toBe("59 minutes");
  expect(formatCountdown(after(60 * MIN), from)).toBe("1 hour");
  expect(formatCountdown(after(47 * HOUR), from)).toBe("47 hours");
  expect(formatCountdown(after(48 * HOUR), from)).toBe("2 days");
  expect(formatCountdown(after(10 * 24 * HOUR + 5 * HOUR), from)).toBe("10 days");
});

test("money shows the currency and two decimals", () => {
  expect(formatMoney(35, "EUR")).toBe("€35.00");
  expect(formatMoney(12.5, "CHF")).toBe("CHF 12.50");
  expect(formatMoney(0, "EUR")).toBe("Free");
});

test("a date is shown in the group's timezone", () => {
  expect(formatWhen(new Date("2027-01-16T18:00:00Z"), "Europe/Zurich")).toBe("Sat 16 Jan, 19:00");
  expect(formatWhen(new Date("2027-07-16T18:00:00Z"), "Europe/Zurich")).toBe("Fri 16 Jul, 20:00");
  expect(formatWhen(new Date("2027-01-16T18:00:00Z"), "America/New_York")).toBe("Sat 16 Jan, 13:00");
});

test("a local date and time in a timezone converts to the right instant, summer and winter", () => {
  expect(zonedTimeToUtc("2027-01-16", "19:00", "Europe/Zurich").toISOString()).toBe("2027-01-16T18:00:00.000Z");
  expect(zonedTimeToUtc("2027-07-16", "19:00", "Europe/Zurich").toISOString()).toBe("2027-07-16T17:00:00.000Z");
  expect(zonedTimeToUtc("2027-01-16", "19:00", "America/New_York").toISOString()).toBe("2027-01-17T00:00:00.000Z");
});

test("an instant converts back to the local date and time fields", () => {
  expect(zonedParts(new Date("2027-07-16T17:00:00Z"), "Europe/Zurich")).toEqual({ date: "2027-07-16", time: "19:00" });
  expect(zonedParts(new Date("2027-01-16T23:30:00Z"), "Europe/Zurich")).toEqual({ date: "2027-01-17", time: "00:30" });
});

test("the day the clocks change still converts correctly", () => {
  // 28 March 2027: 02:00 becomes 03:00 in Zurich.
  expect(zonedTimeToUtc("2027-03-28", "12:00", "Europe/Zurich").toISOString()).toBe("2027-03-28T10:00:00.000Z");
  expect(zonedTimeToUtc("2027-03-27", "12:00", "Europe/Zurich").toISOString()).toBe("2027-03-27T11:00:00.000Z");
});

test("a link is labelled with its site name, and a malformed one never throws", () => {
  expect(linkLabel("https://www.example.com/booking?x=1")).toBe("example.com");
  expect(linkLabel("http://a:b")).toBe("http://a:b");
  expect(linkLabel("http://[")).toBe("http://[");
});
