/** Whether "now" falls inside a person's quiet hours, measured on their own clock. */
export function inQuietHours(
  now: Date,
  prefs: { quietStart: string | null; quietEnd: string | null; timezone: string },
): boolean {
  if (!prefs.quietStart || !prefs.quietEnd) return false;
  const start = minutesOf(prefs.quietStart);
  const end = minutesOf(prefs.quietEnd);
  if (start === end) return false;

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: prefs.timezone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const value = (type: string) => Number(parts.find((part) => part.type === type)!.value);
  const current = value("hour") * 60 + value("minute");

  // 09:00–17:00 is one stretch; 22:00–07:00 wraps around midnight.
  return start < end ? current >= start && current < end : current >= start || current < end;
}

/** "22:00" or "22:00:00" → minutes after midnight. */
function minutesOf(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}
