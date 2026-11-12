import { beforeEach, expect, test } from "vitest";
import { insertGroup, insertMember } from "./fixtures";
import { admin, anonClient, createUser, expectError, signInAs, sql, type TestUser } from "./helpers";
import { advanceClock, loopWithEvent, notificationsOf, setClock, type EventRow, type Loop } from "./loop";
import { clearBuckets, insertAsset, unlock, visibleIds, type Asset } from "./media-helpers";

let g: Loop & { organizer: TestUser; others: TestUser[]; event: EventRow };
let member: TestUser;
let outsider: TestUser;
let normal: Asset;
let hidden: Asset;

beforeEach(async () => {
  await clearBuckets();
  g = await loopWithEvent(4);
  member = g.others.find((u) => u.id !== g.users[0].id)!;
  outsider = await createUser("outsider@test.dev");
  normal = await insertAsset(g.group, member, { event: g.event.id, caption: "Podium" });
  hidden = await insertAsset(g.group, member, { event: g.event.id, hidden: true, caption: "Secret" });
});

async function completeEvent() {
  await setClock(new Date(new Date(g.event.starts_at).getTime() + 60_000));
  await g.organizer.client.rpc("mark_attendance", { p_event: g.event.id, p_user: member.id, p_status: "attended" });
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
}

test("members see normal photos; outsiders see none", async () => {
  expect(await visibleIds(g.users[0], g.group)).toEqual([normal.id]);
  expect(await visibleIds(outsider, g.group)).toEqual([]);
  expect((await anonClient().from("media_assets").select("id")).data ?? []).toEqual([]);
});

test("a hidden photo is invisible without an unlock session, to its uploader too", async () => {
  expect(await visibleIds(member, g.group)).toEqual([normal.id]);
  const direct = await member.client.from("media_assets").select("id, caption, path_thumb").eq("id", hidden.id);
  expect(direct.data).toEqual([]);
});

test("with a live session the hidden photo is visible; after it expires it is not", async () => {
  await unlock(member, g.group, 5);
  expect(await visibleIds(member, g.group)).toEqual([normal.id, hidden.id]);
  expect(await visibleIds(g.users[0], g.group)).toEqual([normal.id]); // someone else's session does not help
  await advanceClock(0.1); // six minutes
  expect(await visibleIds(member, g.group)).toEqual([normal.id]);
});

test("a session for one group does not reveal another group's hidden photos", async () => {
  const other = await insertGroup("Other Group", member);
  await insertMember(other, g.users[0], "member");
  const otherHidden = await insertAsset(other, member, { hidden: true });
  await unlock(member, g.group);
  expect(await visibleIds(member, other)).toEqual([]);
  await unlock(member, other);
  expect(await visibleIds(member, other)).toEqual([otherHidden.id]);
});

test("clients cannot create or extend a session, or write media rows", async () => {
  const session = await member.client.from("vault_unlock_sessions").insert({
    user_id: member.id, group_id: g.group, session_id: "made-up", started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  });
  expect(session.error).not.toBeNull();
  await unlock(member, g.group, 1);
  const extend = await member.client.from("vault_unlock_sessions")
    .update({ expires_at: new Date(Date.now() + 86_400_000).toISOString() }).eq("user_id", member.id).select();
  expect(extend.data ?? []).toEqual([]);
  const unhide = await member.client.from("media_assets").update({ hidden: false }).eq("id", hidden.id).select();
  expect(unhide.data ?? []).toEqual([]);
  const insert = await member.client.from("media_assets").insert({ group_id: g.group, uploader_id: member.id });
  expect(insert.error).not.toBeNull();
  expect((await member.client.from("webauthn_challenges").select("*")).data ?? []).toEqual([]);
});

test("normal queries never return hidden rows: list, count, by event", async () => {
  const byEvent = await member.client.from("media_assets").select("id").eq("event_id", g.event.id);
  expect(byEvent.data!.map((r) => r.id)).toEqual([normal.id]);
  const counted = await member.client.from("media_assets").select("id", { count: "exact", head: true }).eq("group_id", g.group);
  expect(counted.count).toBe(1);
  const byCaption = await member.client.from("media_assets").select("id").ilike("caption", "%secret%");
  expect(byCaption.data).toEqual([]);
});

test("group_memories lists only completed events, and its count and cover ignore hidden photos", async () => {
  const before = await member.client.rpc("group_memories", { p_group: g.group });
  expect(before.data).toEqual([]);
  await completeEvent();
  const { data, error } = await member.client.rpc("group_memories", { p_group: g.group });
  expect(error).toBeNull();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({ event_id: g.event.id, title: "Go-karting", photo_count: 1, cover_path: normal.paths.thumb, attended: 1 });
  await unlock(member, g.group);
  const unlocked = await member.client.rpc("group_memories", { p_group: g.group });
  expect(unlocked.data[0].photo_count).toBe(2);
  expect((await outsider.client.rpc("group_memories", { p_group: g.group })).data ?? []).toEqual([]);
});

test("storage: a member can sign a media path, an outsider cannot, nobody can sign a vault path", async () => {
  const mine = await member.client.storage.from("media").createSignedUrl(normal.paths.thumb, 60);
  expect(mine.error).toBeNull();
  expect((await fetch(mine.data!.signedUrl)).status).toBe(200);
  expect((await outsider.client.storage.from("media").createSignedUrl(normal.paths.thumb, 60)).error).not.toBeNull();

  await unlock(member, g.group);
  for (const user of [member, g.users[0], outsider]) {
    const attempt = await user.client.storage.from("vault").createSignedUrl(hidden.paths.thumb, 60);
    expect(attempt.error, user.email).not.toBeNull();
    const download = await user.client.storage.from("vault").download(hidden.paths.thumb);
    expect(download.error, user.email).not.toBeNull();
  }
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  expect((await fetch(`${base}/storage/v1/object/public/vault/${hidden.paths.thumb}`)).ok).toBe(false);
  expect((await fetch(`${base}/storage/v1/object/public/media/${normal.paths.thumb}`)).ok).toBe(false);
});

test("clients cannot upload to or delete from either bucket", async () => {
  for (const bucket of ["media", "vault"]) {
    const upload = await member.client.storage.from(bucket).upload(`${g.group}/x/thumb.webp`, Buffer.from("x"), { contentType: "image/webp" });
    expect(upload.error, bucket).not.toBeNull();
  }
  await member.client.storage.from("media").remove([normal.paths.thumb]);
  const { data } = await admin.storage.from("media").download(normal.paths.thumb);
  expect(await data!.text()).toContain("bytes of");
});

test("update_media: uploader and admin may; others may not; the activity must be in the same group", async () => {
  const stranger = g.others.find((u) => u.id !== member.id && u.id !== g.users[0].id)!;
  await expectError(stranger.client.rpc("update_media", { p_asset: normal.id, p_caption: "x", p_event: null }), "forbidden");
  await expectError(outsider.client.rpc("update_media", { p_asset: normal.id, p_caption: "x", p_event: null }), "forbidden");
  expect((await member.client.rpc("update_media", { p_asset: normal.id, p_caption: "  New caption ", p_event: null })).error).toBeNull();
  expect((await g.users[0].client.rpc("update_media", { p_asset: normal.id, p_caption: "Owner edit", p_event: g.event.id })).error).toBeNull();
  const { data } = await admin.from("media_assets").select("caption, event_id").eq("id", normal.id).single();
  expect(data).toEqual({ caption: "Owner edit", event_id: g.event.id });

  await expectError(member.client.rpc("update_media", { p_asset: normal.id, p_caption: "x".repeat(281), p_event: null }), "invalid_input");
  // A hidden photo cannot be edited without unlocking: it does not exist for the caller.
  await expectError(member.client.rpc("update_media", { p_asset: hidden.id, p_caption: "x", p_event: null }), "forbidden");
});

test("an activity from another group cannot be attached", async () => {
  const second = await loopWithEventInOtherGroup();
  await expectError(member.client.rpc("update_media", { p_asset: normal.id, p_caption: null, p_event: second }), "invalid_input");
});

/** A second, unrelated group with an approved event; returns the event id. */
async function loopWithEventInOtherGroup(): Promise<string> {
  const [{ id: group }] = await sql`insert into public.groups (name) values ('Elsewhere') returning id`;
  const [{ id: round }] = await sql`
    insert into public.weekly_rounds (group_id, week_start, starts_at, ends_at, status, proposal_deadline)
    values (${group}, '2027-01-04', now(), now() + interval '7 days', 'approved', now()) returning id`;
  const [{ id: proposal }] = await sql`
    insert into public.activity_proposals (group_id, round_id, status, title) values (${group}, ${round}, 'approved', 'Elsewhere') returning id`;
  const [{ id: event }] = await sql`
    insert into public.events (group_id, round_id, proposal_id, title, starts_at) values (${group}, ${round}, ${proposal}, 'Elsewhere', now()) returning id`;
  return event;
}

test("report_media notifies owner and admins and nobody else", async () => {
  const reporter = g.others.find((u) => u.id !== member.id && u.id !== g.users[0].id)!;
  const { error } = await reporter.client.rpc("report_media", { p_asset: normal.id, p_reason: "Please remove this" });
  expect(error).toBeNull();
  expect(await notificationsOf(g.users[0], "photo_reported")).toHaveLength(1);
  expect(await notificationsOf(member, "photo_reported")).toEqual([]);
  expect((await g.users[0].client.from("media_reports").select("reason")).data).toEqual([{ reason: "Please remove this" }]);
  expect((await member.client.from("media_reports").select("reason")).data).toEqual([]);
  await expectError(outsider.client.rpc("report_media", { p_asset: normal.id, p_reason: "x" }), "forbidden");
  await expectError(reporter.client.rpc("report_media", { p_asset: normal.id, p_reason: " " }), "invalid_input");
});

test("a user reads their passkeys without key material; never someone else's", async () => {
  await sql`
    insert into public.vault_credentials (user_id, credential_id, public_key, counter, device_name)
    values (${member.id}, 'cred-1', 'c2VjcmV0LWtleQ', 7, 'iPhone')`;
  const mine = await member.client.from("vault_credentials").select("id, device_name, created_at, last_used_at");
  expect(mine.data).toHaveLength(1);
  expect(mine.data![0].device_name).toBe("iPhone");
  expect((await member.client.from("vault_credentials").select("public_key")).error).not.toBeNull();
  expect((await member.client.from("vault_credentials").select("counter")).error).not.toBeNull();
  expect((await g.users[0].client.from("vault_credentials").select("id")).data).toEqual([]);
});

test("unlocking on one device does not unlock another device signed in to the same account", async () => {
  await unlock(member, g.group);
  const secondDevice = await signInAs(member.email);
  const seen = await secondDevice.from("media_assets").select("id").eq("group_id", g.group);
  expect(seen.data!.map((r) => r.id)).toEqual([normal.id]);
  expect(await visibleIds(member, g.group)).toEqual([normal.id, hidden.id]);
});

test("lock_vault ends the caller's session at once", async () => {
  await unlock(member, g.group);
  expect((await member.client.rpc("lock_vault", { p_group: g.group })).error).toBeNull();
  expect(await visibleIds(member, g.group)).toEqual([normal.id]);
});
