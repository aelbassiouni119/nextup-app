import "server-only";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { adminClient } from "@/server/admin";

export type CodeDecision = "send_existing" | "send_new" | "deny";

const WINDOW_SECONDS = 15 * 60;
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 20;
/** How many new accounts one invitation link may start in a day. */
export const INVITE_NEW_ACCOUNT_CAP = 60;

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The caller's network address as reported by the hosting platform's proxy.
 * `x-real-ip` and the last entry of `x-forwarded-for` are set by the proxy; earlier
 * entries are whatever the client chose to send and are ignored.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return forwarded?.at(-1) ?? "unknown";
}

/**
 * Decides whether an email address may receive a sign-in code.
 *
 * There is no public sign-up. A code is sent only to:
 *   1. someone who has signed in before (that is what proves they own the address),
 *   2. someone holding a valid invitation (for that email, if the invitation names one),
 *   3. the bootstrap owner, while the app has no groups at all.
 *
 * An account that was created for a code request but never signed in to counts as new:
 * it needs rule 2 or 3 again every time.
 */
export async function decideCodeRequest(input: {
  email: string;
  inviteToken?: string;
}): Promise<CodeDecision> {
  const email = normaliseEmail(input.email);
  if (!email) return "deny";

  const admin = adminClient();

  const state = await admin.rpc("auth_user_state", { p_email: email });
  if (state.error) throw state.error;
  if (state.data === "active") return "send_existing";

  if (input.inviteToken && (await invitationAllows(input.inviteToken, email))) {
    return "send_new";
  }

  const bootstrap = normaliseEmail(process.env.BOOTSTRAP_EMAIL ?? "");
  if (bootstrap && email === bootstrap) {
    const groups = await admin.from("groups").select("id", { count: "exact", head: true });
    if (groups.count === 0) return "send_new";
  }

  return "deny";
}

async function invitationAllows(token: string, email: string): Promise<boolean> {
  const { data } = await adminClient().rpc("peek_invitation", { p_token: token });
  const invitation = (data as { email: string | null; valid: boolean }[] | null)?.[0];
  if (!invitation?.valid) return false;
  return invitation.email === null || normaliseEmail(invitation.email) === email;
}

/**
 * Emails a one-time code (and link) to an address that `decideCodeRequest` approved.
 * `next` is the in-app path to open after signing in through the emailed link.
 */
export async function sendSignInCode(
  email: string,
  decision: Exclude<CodeDecision, "deny">,
  next: string,
): Promise<void> {
  const address = normaliseEmail(email);

  if (decision === "send_new") {
    const created = await adminClient().auth.admin.createUser({ email: address, email_confirm: true });
    // Already there: an earlier request for this address created it, or two requests raced.
    if (created.error && created.error.code !== "email_exists") throw created.error;
  }

  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const redirect = `${process.env.NEXT_PUBLIC_APP_URL}/auth/confirm?next=${encodeURIComponent(next)}`;
  const { error } = await anon.auth.signInWithOtp({
    email: address,
    options: { shouldCreateUser: false, emailRedirectTo: redirect },
  });
  if (error) throw error;
}

async function withinLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await adminClient().rpc("check_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  return data === true;
}

type Deps = {
  /** Sends the email. Replaced in tests. */
  send?: (email: string, decision: Exclude<CodeDecision, "deny">, next: string) => Promise<void>;
  /** Runs work after the reply has gone out. The route passes Next's `after`. */
  defer?: (task: () => Promise<void>) => void;
};

/**
 * Handles one "send me a code" request.
 *
 * Returns "ok" whether or not an email goes out, and does the sending after the reply, so
 * neither the answer nor how long it takes shows whether the address has an account.
 * Only a caller flooding from one network address is told "rate_limited".
 */
export async function handleCodeRequest(
  input: { email: string; inviteToken?: string; next: string; ip: string },
  deps: Deps = {},
): Promise<"ok" | "rate_limited"> {
  const send = deps.send ?? sendSignInCode;
  const defer = deps.defer ?? ((task) => void task());
  const email = normaliseEmail(input.email);

  if (!(await withinLimit(`code:ip:${input.ip}`, MAX_PER_IP, WINDOW_SECONDS))) {
    return "rate_limited";
  }

  // Over the per-address limit: drop it silently. Telling the caller would let anyone lock
  // a person out of signing in by requesting codes for their address.
  if (!(await withinLimit(`code:email:${email}`, MAX_PER_EMAIL, WINDOW_SECONDS))) {
    return "ok";
  }

  const decision = await decideCodeRequest({ email, inviteToken: input.inviteToken });
  if (decision === "deny") return "ok";

  if (decision === "send_new" && input.inviteToken) {
    const tokenKey = createHash("sha256").update(input.inviteToken).digest("hex");
    if (!(await withinLimit(`code:invite:${tokenKey}`, INVITE_NEW_ACCOUNT_CAP, 86_400))) {
      return "ok";
    }
  }

  defer(async () => {
    try {
      await adminClient().rpc("purge_unverified_users");
      await send(email, decision, input.next);
    } catch (error) {
      console.error("request-code: sending failed", error);
    }
  });

  return "ok";
}
