import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { ENROLMENT_WAIT_HOURS, enrolmentDecision, relyingParty, type EnrolmentDecision } from "./policy";

/**
 * Passkey ceremonies for the hidden gallery.
 *
 * Nothing here trusts the browser: challenges are stored on the server and used once, the
 * answer is verified against the stored public key, and user verification (Face ID, Touch ID
 * or the device passcode) is required every time.
 */

type Transports = WebAuthnCredential["transports"];

export type Caller = { id: string; email: string; lastSignInAt: Date | null; sessionId: string };

/** The signed-in person and the id of their sign-in session on this device, or null. */
export async function getCaller(): Promise<Caller | null> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser(); // verified with the auth server
  if (!auth.user) return null;

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { session_id?: string; sub?: string };
  if (!claims.session_id || claims.sub !== auth.user.id) return null;

  return {
    id: auth.user.id,
    email: auth.user.email ?? "",
    lastSignInAt: auth.user.last_sign_in_at ? new Date(auth.user.last_sign_in_at) : null,
    sessionId: claims.session_id,
  };
}

type StoredCredential = { id: string; credential_id: string; public_key: string; counter: number; transports: string[] | null };

async function credentialsOf(userId: string): Promise<StoredCredential[]> {
  const { data } = await adminClient()
    .from("vault_credentials")
    .select("id, credential_id, public_key, counter, transports")
    .eq("user_id", userId);
  return (data ?? []) as StoredCredential[];
}

async function openEnrolment(userId: string) {
  const { data } = await adminClient()
    .from("vault_enrolments")
    .select("id, status, available_at")
    .eq("user_id", userId)
    .in("status", ["pending", "approved"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? { id: data.id as string, status: data.status as string, availableAt: new Date(data.available_at) } : null;
}

async function dbNow(): Promise<Date> {
  const { data } = await adminClient().rpc("app_now");
  return data ? new Date(data) : new Date();
}

/** Whether this person may add a passkey on this device right now, and what stands in the way. */
export async function enrolmentState(caller: Caller) {
  const [credentials, enrolment, now] = await Promise.all([credentialsOf(caller.id), openEnrolment(caller.id), dbNow()]);
  const decision: EnrolmentDecision = enrolmentDecision({
    credentialCount: credentials.length,
    lastSignInAt: caller.lastSignInAt,
    enrolment,
    now,
    realNow: new Date(),
  });
  return { decision, credentialCount: credentials.length, enrolment };
}

// --- Adding a passkey ------------------------------------------------------------------------

export async function registrationOptions(caller: Caller) {
  const state = await enrolmentState(caller);
  if (state.decision !== "allowed") throw new Error(state.decision);

  const rp = relyingParty();
  const existing = await credentialsOf(caller.id);
  const options = await generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName: caller.email,
    userID: new TextEncoder().encode(caller.id),
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({ id: c.credential_id, transports: (c.transports ?? undefined) as Transports })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });

  await adminClient().rpc("store_webauthn_challenge", { p_user: caller.id, p_kind: "register", p_challenge: options.challenge });
  return options;
}

export async function verifyRegistration(caller: Caller, response: RegistrationResponseJSON, deviceName: string) {
  const admin = adminClient();
  const { data: stored } = await admin.rpc("consume_webauthn_challenge", { p_user: caller.id, p_kind: "register" });
  const challenge = (stored as { challenge: string }[] | null)?.[0]?.challenge;
  if (!challenge) throw new Error("challenge_expired");

  // Checked again: the rules may have changed between asking and answering.
  const state = await enrolmentState(caller);
  if (state.decision !== "allowed") throw new Error(state.decision);

  const rp = relyingParty();
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.id,
    requireUserVerification: true,
  }).catch(() => null);
  if (!verification?.verified || !verification.registrationInfo) throw new Error("passkey_rejected");

  const { credential } = verification.registrationInfo;
  const { error } = await admin.from("vault_credentials").insert({
    user_id: caller.id,
    credential_id: credential.id,
    public_key: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    transports: credential.transports ?? null,
    device_name: deviceName.trim().slice(0, 60) || "This device",
  });
  if (error) throw new Error("passkey_rejected");

  if (state.enrolment) {
    await admin.from("vault_enrolments").update({ status: "used", decided_at: new Date().toISOString() }).eq("id", state.enrolment.id);
  }
}

/** Asks to add a passkey on a further device. Usable after 24 hours, or once approved elsewhere. */
export async function requestEnrolment(caller: Caller): Promise<void> {
  const admin = adminClient();
  const now = await dbNow();
  await admin.from("vault_enrolments").update({ status: "cancelled", decided_at: now.toISOString() }).eq("user_id", caller.id).eq("status", "pending");
  const { data } = await admin
    .from("vault_enrolments")
    .insert({ user_id: caller.id, available_at: new Date(now.getTime() + ENROLMENT_WAIT_HOURS * 3_600_000).toISOString() })
    .select("id")
    .single();

  // Tell the person on their other devices: if this was not them, they can ignore or remove it.
  const { data: groups } = await admin.from("group_members").select("group_id").eq("user_id", caller.id).limit(1);
  if (groups?.[0] && data) {
    await admin.rpc("notify", {
      p_user: caller.id,
      p_group: groups[0].group_id,
      p_kind: "passkey_requested",
      p_title: "A new device asked to open hidden galleries",
      p_body: "Approve it from your profile on a device that already can, or it becomes usable in 24 hours. Not you? Cancel it there.",
      p_link: "/profile",
      p_dedupe: `enrolment:${data.id}`,
    });
  }
}

/** Approves a pending request. Only from a device that has itself unlocked a hidden gallery just now. */
export async function approveEnrolment(caller: Caller, enrolmentId: string): Promise<void> {
  const admin = adminClient();
  const now = await dbNow();
  const { data: live } = await admin
    .from("vault_unlock_sessions")
    .select("group_id")
    .eq("user_id", caller.id)
    .eq("session_id", caller.sessionId)
    .gt("expires_at", now.toISOString())
    .limit(1);
  if (!live?.length) throw new Error("vault_locked");

  const { data } = await admin
    .from("vault_enrolments")
    .update({ status: "approved", decided_at: now.toISOString() })
    .eq("id", enrolmentId)
    .eq("user_id", caller.id)
    .eq("status", "pending")
    .select("id");
  if (!data?.length) throw new Error("request_closed");
}

export async function cancelEnrolment(caller: Caller, enrolmentId: string): Promise<void> {
  await adminClient()
    .from("vault_enrolments")
    .update({ status: "cancelled", decided_at: new Date().toISOString() })
    .eq("id", enrolmentId)
    .eq("user_id", caller.id)
    .in("status", ["pending", "approved"]);
}

// --- Unlocking -------------------------------------------------------------------------------

async function isMember(userId: string, groupId: string): Promise<boolean> {
  const { data } = await adminClient().from("group_members").select("user_id").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
  return !!data;
}

export async function unlockOptions(caller: Caller, groupId: string) {
  if (!(await isMember(caller.id, groupId))) throw new Error("forbidden");
  const credentials = await credentialsOf(caller.id);
  if (credentials.length === 0) throw new Error("not_enrolled");

  const options = await generateAuthenticationOptions({
    rpID: relyingParty().id,
    allowCredentials: credentials.map((c) => ({ id: c.credential_id, transports: (c.transports ?? undefined) as Transports })),
    userVerification: "required",
  });

  // The group is stored with the challenge, so the answer cannot be redirected to another group.
  await adminClient().rpc("store_webauthn_challenge", { p_user: caller.id, p_kind: "unlock", p_challenge: options.challenge, p_group: groupId });
  return options;
}

/** Verifies the passkey answer and, if it holds, opens the hidden gallery on this device. */
export async function verifyUnlock(caller: Caller, response: AuthenticationResponseJSON): Promise<{ groupId: string; until: Date }> {
  const admin = adminClient();
  const { data: stored } = await admin.rpc("consume_webauthn_challenge", { p_user: caller.id, p_kind: "unlock" });
  const pending = (stored as { challenge: string; group_id: string | null }[] | null)?.[0];
  if (!pending?.group_id) throw new Error("challenge_expired");
  if (!(await isMember(caller.id, pending.group_id))) throw new Error("forbidden");

  const credential = (await credentialsOf(caller.id)).find((c) => c.credential_id === response.id);
  if (!credential) throw new Error("passkey_rejected");

  const rp = relyingParty();
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.id,
    requireUserVerification: true,
    credential: {
      id: credential.credential_id,
      publicKey: new Uint8Array(Buffer.from(credential.public_key, "base64url")),
      counter: Number(credential.counter),
      transports: (credential.transports ?? undefined) as Transports,
    },
  }).catch(() => null);
  if (!verification?.verified || !verification.authenticationInfo.userVerified) throw new Error("passkey_rejected");

  await admin
    .from("vault_credentials")
    .update({ counter: verification.authenticationInfo.newCounter, last_used_at: new Date().toISOString() })
    .eq("id", credential.id);

  const { data: until } = await admin.rpc("open_vault_session", {
    p_user: caller.id,
    p_group: pending.group_id,
    p_session: caller.sessionId,
  });
  return { groupId: pending.group_id, until: new Date(until) };
}

/** Slides this device's live session for the group. Returns the new expiry, or null if locked. */
export async function touchSession(caller: Caller, groupId: string): Promise<Date | null> {
  const { data } = await adminClient().rpc("touch_vault_session", { p_user: caller.id, p_group: groupId, p_session: caller.sessionId });
  return data ? new Date(data) : null;
}
