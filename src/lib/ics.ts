/** Builds a calendar file (.ics, RFC 5545) for one event, readable by Apple Calendar and others. */

export type IcsEvent = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: Date;
  endsAt: Date | null;
  /** Link back to the event in the app. */
  url: string;
};

const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;
const MAX_LINE_BYTES = 75;

/** 20270116T180000Z */
function utcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/**
 * Lines may be at most 75 bytes. Longer ones continue on the next line after a space.
 * Counting bytes rather than characters keeps accented letters from being cut in half.
 */
function fold(line: string): string[] {
  const folded: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char, "utf8");
    if (bytes + size > MAX_LINE_BYTES) {
      folded.push(current);
      current = " ";
      bytes = 1;
    }
    current += char;
    bytes += size;
  }
  folded.push(current);
  return folded;
}

export function eventToIcs(event: IcsEvent): string {
  const end = event.endsAt ?? new Date(event.startsAt.getTime() + DEFAULT_DURATION_MS);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Next Up//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.id}@nextup`,
    `DTSTAMP:${utcStamp(event.startsAt)}`,
    `DTSTART:${utcStamp(event.startsAt)}`,
    `DTEND:${utcStamp(end)}`,
    `SUMMARY:${escapeText(event.title)}`,
    event.description ? `DESCRIPTION:${escapeText(event.description)}` : null,
    event.location ? `LOCATION:${escapeText(event.location)}` : null,
    `URL:${event.url}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => line !== null);

  return lines.flatMap(fold).join("\r\n") + "\r\n";
}
