import { expect, test } from "vitest";
import { eventToIcs } from "@/lib/ics";

const event = {
  id: "11111111-2222-3333-4444-555555555555",
  title: "Go-karting",
  description: "Two heats and a final.",
  location: "Kartbahn Zürich, Hardstrasse 1",
  startsAt: new Date("2027-01-16T19:00:00+01:00"),
  endsAt: new Date("2027-01-16T21:30:00+01:00"),
  url: "https://example.com/g/abc/events/111",
};

const lines = (ics: string) => ics.split("\r\n");

test("it is a calendar with one event", () => {
  const ics = eventToIcs(event);
  expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  expect(lines(ics).filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
  expect(lines(ics)).toContain("UID:11111111-2222-3333-4444-555555555555@nextup");
  expect(lines(ics)).toContain("SUMMARY:Go-karting");
});

test("times are written in UTC", () => {
  const ics = lines(eventToIcs(event));
  expect(ics).toContain("DTSTART:20270116T180000Z");
  expect(ics).toContain("DTEND:20270116T203000Z");
});

test("a missing end time defaults to two hours", () => {
  expect(lines(eventToIcs({ ...event, endsAt: null }))).toContain("DTEND:20270116T200000Z");
});

test("commas, semicolons, backslashes and newlines are escaped", () => {
  const ics = lines(eventToIcs({ ...event, title: "Dinner; drinks, maybe\\more", description: "Line one\nLine two" }));
  expect(ics).toContain(String.raw`SUMMARY:Dinner\; drinks\, maybe\\more`);
  expect(ics).toContain(String.raw`DESCRIPTION:Line one\nLine two`);
  expect(ics).toContain(String.raw`LOCATION:Kartbahn Zürich\, Hardstrasse 1`);
});

test("empty fields are left out", () => {
  const ics = eventToIcs({ ...event, description: null, location: null });
  expect(ics).not.toContain("DESCRIPTION");
  expect(ics).not.toContain("LOCATION");
});

test("long lines are folded at 75 bytes and every line ends with CRLF", () => {
  const ics = eventToIcs({ ...event, description: "ä".repeat(120) });
  expect(ics.replaceAll("\r\n", "")).not.toContain("\n");
  for (const line of lines(ics)) {
    expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
  }
  // Unfolding restores the original text.
  expect(ics.replaceAll("\r\n ", "")).toContain(`DESCRIPTION:${"ä".repeat(120)}`);
});
