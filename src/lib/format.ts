/**
 * Date, time and money formatting.
 *
 * Text is assembled from parts instead of taken whole from `Intl`, because the server and
 * different browsers punctuate full date strings differently ("16 Jan 2027, 19:00" versus
 * "16 Jan 2027 at 19:00"), which breaks server-rendered pages.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "3 days", "5 hours", "12 minutes", or "now" once less than a minute is left. */
export function formatCountdown(to: Date, from: Date): string {
  const left = to.getTime() - from.getTime();
  if (left < MINUTE) return "now";
  const [count, unit] =
    left >= 2 * DAY
      ? [Math.floor(left / DAY), "day"]
      : left >= HOUR
        ? [Math.floor(left / HOUR), "hour"]
        : [Math.floor(left / MINUTE), "minute"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

const SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };

export function formatMoney(amount: number, currency: string): string {
  if (amount === 0) return "Free";
  const value = amount.toFixed(2);
  return SYMBOLS[currency] ? `${SYMBOLS[currency]}${value}` : `${currency} ${value}`;
}

function parts(date: Date, timeZone: string): Record<string, string> {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
}

/** "Sat 16 Jan, 19:00" in the given timezone. */
export function formatWhen(date: Date, timeZone: string): string {
  const p = parts(date, timeZone);
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute}`;
}

/** "Sat 16 Jan" in the given timezone. */
export function formatDay(date: Date, timeZone: string): string {
  const p = parts(date, timeZone);
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** "19:00" in the given timezone. */
export function formatTime(date: Date, timeZone: string): string {
  const p = parts(date, timeZone);
  return `${p.hour}:${p.minute}`;
}

function numericParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour, minute: +p.minute, second: +p.second, raw: p };
}

/** How far ahead of UTC the timezone is at that instant, in milliseconds. */
function offsetAt(date: Date, timeZone: string): number {
  const p = numericParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The instant at which clocks in `timeZone` show `date` ("YYYY-MM-DD") and `time` ("HH:MM").
 * Used to turn the date and time fields of a form into a timestamp.
 */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);

  // The offset depends on the instant, which is what we are solving for: guess, then correct once.
  const guess = new Date(wallClock - offsetAt(new Date(wallClock), timeZone));
  return new Date(wallClock - offsetAt(guess, timeZone));
}

/** The date ("YYYY-MM-DD") and time ("HH:MM") that clocks in `timeZone` show at `date`. */
export function zonedParts(date: Date, timeZone: string): { date: string; time: string } {
  const { raw } = numericParts(date, timeZone);
  return { date: `${raw.year}-${raw.month}-${raw.day}`, time: `${raw.hour}:${raw.minute}` };
}

/**
 * A short label for a link: the site name. Falls back to the text itself when it is not a
 * valid address, so a malformed stored link can never break the page that shows it.
 */
export function linkLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}
