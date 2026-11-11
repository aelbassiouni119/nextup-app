/** Reads sign-in emails from the local Supabase mail catcher (Mailpit). */

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";

type Summary = { ID: string; Created: string };

async function messagesTo(email: string): Promise<Summary[]> {
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
  const body = (await response.json()) as { messages: Summary[] };
  return body.messages;
}

export async function mailCount(email: string): Promise<number> {
  return (await messagesTo(email)).length;
}

export async function clearMail(): Promise<void> {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE" });
}

/** Waits for a sign-in email sent to `email` after `since` and returns its 6-digit code. */
export async function latestCode(email: string, since: Date): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const fresh = (await messagesTo(email)).find((m) => new Date(m.Created) >= since);
    if (fresh) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as { Text: string };
      const code = message.Text.match(/\b\d{6}\b/)?.[0];
      if (code) return code;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`No sign-in email arrived for ${email}`);
}

/** Waits for a sign-in email sent to `email` after `since` and returns the link inside it. */
export async function latestLink(email: string, since: Date): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const fresh = (await messagesTo(email)).find((m) => new Date(m.Created) >= since);
    if (fresh) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as { HTML: string };
      const href = message.HTML.match(/href="([^"]*\/auth\/confirm[^"]*)"/)?.[1];
      if (href) return href.replaceAll("&amp;", "&");
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`No sign-in email arrived for ${email}`);
}
