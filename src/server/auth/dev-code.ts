import "server-only";
import { adminClient } from "@/server/admin";
import { decideCodeRequest, normaliseEmail } from "@/server/auth/request-code";

// This machine, or its address on a private network (so a phone on the same Wi-Fi can
// reach the dev server: see `npm run dev:phone`). Never a public host.
const LOCAL =
  /^https?:\/\/(127\.0\.0\.1|localhost|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})(:\d+)?(\/|$)/;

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

/**
 * LOCAL DEVELOPMENT ONLY: a one-time sign-in token for this address, so the developer can
 * sign in without a code. Null when the address may not sign in, or outside local development.
 *
 * The invite-only rule still holds: the address needs an account, a valid invitation, or to
 * be the bootstrap owner. The one difference from the real flow is that an account nobody
 * has signed in to yet (the seeded demo members) is accepted.
 */
export async function devSignInToken(email: string, inviteToken?: string): Promise<string | null> {
  if (!devCodesEnabled()) return null;
  const address = normaliseEmail(email);
  if (!address) return null;
  const admin = adminClient();

  const decision = await decideCodeRequest({ email: address, inviteToken });
  if (decision === "deny") {
    const state = await admin.rpc("auth_user_state", { p_email: address });
    if (state.error) throw state.error;
    if (state.data === "none") return null;
  }
  if (decision === "send_new") {
    const created = await admin.auth.admin.createUser({ email: address, email_confirm: true });
    if (created.error && created.error.code !== "email_exists") throw created.error;
  }

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email: address });
  if (link.error) throw link.error;
  return link.data.properties.hashed_token;
}
