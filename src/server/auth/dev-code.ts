import "server-only";

const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;

/**
 * Local development convenience: show the sign-in code on screen instead of making the
 * developer open the local inbox.
 *
 * This must never be on in a real deployment, so three things all have to be true:
 * a development build, a Supabase stack on this machine, and a mail catcher on this machine.
 */
export function devCodesEnabled(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    LOCAL.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") &&
    LOCAL.test(process.env.MAILPIT_URL ?? "")
  );
}

type Summary = { ID: string; Created: string };

/** The newest sign-in code the local mail catcher holds for this address, sent after `since`. */
export async function latestDevCode(email: string, since: Date): Promise<string | null> {
  if (!devCodesEnabled()) return null;
  const inbox = process.env.MAILPIT_URL!;

  const search = await fetch(`${inbox}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`, { cache: "no-store" });
  if (!search.ok) return null;
  const { messages } = (await search.json()) as { messages: Summary[] };
  const fresh = messages.find((m) => new Date(m.Created) >= since);
  if (!fresh) return null;

  const message = await fetch(`${inbox}/api/v1/message/${fresh.ID}`, { cache: "no-store" });
  if (!message.ok) return null;
  const { Text } = (await message.json()) as { Text: string };
  return Text.match(/\b\d{6}\b/)?.[0] ?? null;
}
