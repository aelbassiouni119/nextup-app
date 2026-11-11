import "server-only";
import { createClient } from "@supabase/supabase-js";
import { adminClient } from "@/server/admin";

export type CodeDecision = "send_existing" | "send_new" | "deny";

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Decides whether an email address may receive a sign-in code.
 *
 * There is no public sign-up. A code is sent only to:
 *   1. someone who already has an account,
 *   2. someone holding a valid invitation (for that email, if the invitation names one),
 *   3. the bootstrap owner, while the app has no groups at all.
 */
export async function decideCodeRequest(input: {
  email: string;
  inviteToken?: string;
}): Promise<CodeDecision> {
  const email = normaliseEmail(input.email);
  if (!email) return "deny";

  const admin = adminClient();

  const existing = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing.data) return "send_existing";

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
    // Two requests racing for the same new address: the loser finds the user already there.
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
