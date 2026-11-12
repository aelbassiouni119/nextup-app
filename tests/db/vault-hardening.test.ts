/**
 * Regression tests for the Phase 3 review: the passkey ceremonies themselves, and the rules
 * about who may change which devices open the hidden gallery.
 */
import sharp from "sharp";
import { beforeEach, expect, test } from "vitest";
import { deletePhoto, reconcileMoves, setHidden, storePhoto } from "@/server/media/store";
import { removeCredential, unlockOptions, verifyUnlock, type Caller } from "@/server/vault/webauthn";
import { assertion, enrol, newSoftKey, type SoftKey } from "./authenticator";
import { admin, createUser, sql, type TestUser } from "./helpers";
import { groupOf, type Loop } from "./loop";
import { clearBuckets, sessionIdOf, unlock, visibleIds } from "./media-helpers";

let g: Loop;
let user: TestUser;
let caller: Caller;
let key: SoftKey;

async function callerFor(who: TestUser): Promise<Caller> {
  return { id: who.id, email: who.email, signedInAt: new Date(), sessionId: await sessionIdOf(who) };
}

beforeEach(async () => {
  await clearBuckets();
  g = await groupOf(3);
  user = g.users[1];
  caller = await callerFor(user);
  key = newSoftKey();
  await enrol(user, key);
});

const challengeFor = async (who = caller, group = g.group) => (await unlockOptions(who, group)).challenge;
const isUnlocked = async () => (await visibleIds(user, g.group), (await sql`
  select 1 from public.vault_unlock_sessions where user_id = ${user.id} and expires_at > public.app_now()`).length > 0);

// --- The unlock ceremony, verified by the server ---------------------------------------------

test("a correct answer from the enrolled device opens the hidden gallery on that device", async () => {
  const result = await verifyUnlock(caller, assertion(key, { challenge: await challengeFor() }));
  expect(result.groupId).toBe(g.group);
  expect(await isUnlocked()).toBe(true);
  const [{ counter }] = await sql`select counter from public.vault_credentials where user_id = ${user.id}`;
  expect(Number(counter)).toBe(1);
});

test("the same answer cannot be used twice", async () => {
  const answer = assertion(key, { challenge: await challengeFor() });
  await verifyUnlock(caller, answer);
  await sql`delete from public.vault_unlock_sessions`;
  await expect(verifyUnlock(caller, answer)).rejects.toThrow("challenge_expired");
  expect(await isUnlocked()).toBe(false);
});

test("an answer to a different challenge is refused", async () => {
  await challengeFor();
  await expect(verifyUnlock(caller, assertion(key, { challenge: "bm90LXRoZS1jaGFsbGVuZ2U" }))).rejects.toThrow("passkey_rejected");
  expect(await isUnlocked()).toBe(false);
});

test("an answer produced on another website is refused", async () => {
  await expect(
    verifyUnlock(caller, assertion(key, { challenge: await challengeFor(), origin: "https://evil.example" })),
  ).rejects.toThrow("passkey_rejected");
  await expect(
    verifyUnlock(caller, assertion(key, { challenge: await challengeFor(), rpId: "evil.example" })),
  ).rejects.toThrow("passkey_rejected");
  expect(await isUnlocked()).toBe(false);
});

test("an answer without user verification (no Face ID, Touch ID or passcode) is refused", async () => {
  await expect(
    verifyUnlock(caller, assertion(key, { challenge: await challengeFor(), userVerified: false })),
  ).rejects.toThrow("passkey_rejected");
  expect(await isUnlocked()).toBe(false);
});

test("someone else's passkey does not open my session, and mine does not open theirs", async () => {
  const other = g.users[2];
  const otherKey = newSoftKey();
  await enrol(other, otherKey);
  await expect(verifyUnlock(caller, assertion(otherKey, { challenge: await challengeFor() }))).rejects.toThrow("passkey_rejected");
  // An answer signed for my challenge, presented by the other person, finds no challenge of theirs.
  const mine = assertion(key, { challenge: await challengeFor() });
  await expect(verifyUnlock(await callerFor(other), mine)).rejects.toThrow("challenge_expired");
});

test("a signature made with the wrong key is refused", async () => {
  const impostor = { ...newSoftKey(), credentialId: key.credentialId };
  await expect(verifyUnlock(caller, assertion(impostor, { challenge: await challengeFor() }))).rejects.toThrow("passkey_rejected");
});

test("a counter that goes backwards (a cloned key) is refused", async () => {
  await verifyUnlock(caller, assertion(key, { challenge: await challengeFor(), counter: 5 }));
  await expect(
    verifyUnlock(caller, assertion(key, { challenge: await challengeFor(), counter: 3 })),
  ).rejects.toThrow("passkey_rejected");
});

test("a non-member cannot even ask to unlock a group", async () => {
  const outsider = await createUser("outsider@test.dev");
  await enrol(outsider, newSoftKey());
  await expect(unlockOptions(await callerFor(outsider), g.group)).rejects.toThrow("forbidden");
});

// --- Changing which devices can open it --------------------------------------------------------

test("a passkey can only be removed from a device that has just unlocked", async () => {
  const [{ id }] = await sql`select id from public.vault_credentials where user_id = ${user.id}`;
  await expect(removeCredential(caller, id)).rejects.toThrow("vault_locked");
  expect(await sql`select 1 from public.vault_credentials where user_id = ${user.id}`).toHaveLength(1);

  await unlock(user, g.group);
  await removeCredential(caller, id);
  expect(await sql`select 1 from public.vault_credentials where user_id = ${user.id}`).toHaveLength(0);
});

test("nobody removes another person's passkey", async () => {
  const [{ id }] = await sql`select id from public.vault_credentials where user_id = ${user.id}`;
  const other = g.users[2];
  await unlock(other, g.group);
  await expect(removeCredential(await callerFor(other), id)).rejects.toThrow("not_found");
});

test("the sign-in a device shows is its own, not the account's latest", async () => {
  const { data } = await admin.rpc("auth_session_started", { p_session: caller.sessionId });
  expect(Math.abs(new Date(data).getTime() - Date.now())).toBeLessThan(60_000);
  expect((await user.client.rpc("auth_session_started", { p_session: caller.sessionId })).error).not.toBeNull();
});

// --- Hiding and deleting photos safely ---------------------------------------------------------

const jpeg = () => sharp({ create: { width: 600, height: 400, channels: 3, background: "#884422" } }).jpeg().toBuffer();
const filesIn = async (bucket: string, asset: string) =>
  ((await admin.storage.from(bucket).list(`${g.group}/${asset}`)).data ?? []).map((f) => f.name).sort();
const ALL = ["display.webp", "original.jpg", "thumb.webp"];

test("a move that stopped halfway is finished by the repair pass", async () => {
  const id = await storePhoto({ groupId: g.group, userId: user.id, bytes: await jpeg() });
  // The row says hidden, one file made it to the vault, two are still in the open bucket.
  const path = `${g.group}/${id}/thumb.webp`;
  const { data: blob } = await admin.storage.from("media").download(path);
  await admin.storage.from("vault").upload(path, Buffer.from(await blob!.arrayBuffer()), { contentType: "image/webp" });
  await admin.storage.from("media").remove([path]);
  await admin.from("media_assets").update({ hidden: true }).eq("id", id);

  expect(await reconcileMoves()).toBe(1);
  expect(await filesIn("media", id)).toEqual([]);
  expect(await filesIn("vault", id)).toEqual(ALL);
  const { data } = await admin.from("media_assets").select("hidden, bucket").eq("id", id).single();
  expect(data).toEqual({ hidden: true, bucket: "vault" });
  expect(await reconcileMoves()).toBe(0);
});

test("hiding and un-hiding the same photo at the same moment ends in one consistent place", async () => {
  const id = await storePhoto({ groupId: g.group, userId: user.id, bytes: await jpeg() });
  await Promise.allSettled([setHidden(id, true), setHidden(id, false), setHidden(id, true)]);
  await reconcileMoves();
  const { data } = await admin.from("media_assets").select("hidden, bucket").eq("id", id).single();
  expect(data!.bucket).toBe(data!.hidden ? "vault" : "media");
  expect(await filesIn(data!.bucket, id)).toEqual(ALL);
  expect(await filesIn(data!.hidden ? "media" : "vault", id)).toEqual([]);
});

test("deleting while a move is running leaves no files behind in either bucket", async () => {
  const id = await storePhoto({ groupId: g.group, userId: user.id, bytes: await jpeg() });
  await Promise.allSettled([setHidden(id, true), deletePhoto(id)]);
  await deletePhoto(id).catch(() => {});
  expect((await admin.from("media_assets").select("id").eq("id", id)).data).toEqual([]);
  expect(await filesIn("media", id)).toEqual([]);
  expect(await filesIn("vault", id)).toEqual([]);
});

// --- Reports -------------------------------------------------------------------------------------

test("admins see a report only while they can see the photo; resolving it closes it", async () => {
  const owner = g.users[0];
  const id = await storePhoto({ groupId: g.group, userId: user.id, bytes: await jpeg() });
  const { data: report } = await user.client.rpc("report_media", { p_asset: id, p_reason: "Not this one" });
  expect((await owner.client.from("media_reports").select("id").is("resolved_at", null)).data).toHaveLength(1);

  await setHidden(id, true);
  expect((await owner.client.from("media_reports").select("id")).data).toEqual([]); // not unlocked
  await unlock(owner, g.group);
  expect((await owner.client.from("media_reports").select("id")).data).toHaveLength(1);

  expect((await g.users[2].client.rpc("resolve_media_report", { p_report: report })).error?.message).toBe("forbidden");
  expect((await owner.client.rpc("resolve_media_report", { p_report: report })).error).toBeNull();
  expect((await owner.client.from("media_reports").select("id").is("resolved_at", null)).data).toEqual([]);
});
