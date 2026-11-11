import sharp from "sharp";
import { beforeEach, expect, test } from "vitest";
import { deletePhoto, setHidden, storePhoto } from "@/server/media/store";
import { admin, createUser, sql, type TestUser } from "./helpers";
import { loopWithEvent, type EventRow, type Loop } from "./loop";
import { clearBuckets, unlock, visibleIds } from "./media-helpers";

let g: Loop & { organizer: TestUser; others: TestUser[]; event: EventRow };
let member: TestUser;
let bytes: Buffer;

beforeEach(async () => {
  await clearBuckets();
  g = await loopWithEvent(4);
  member = g.others[0];
  bytes = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#3366cc" } }).jpeg().toBuffer();
});

async function row(id: string) {
  const { data } = await admin.from("media_assets").select("*").eq("id", id).maybeSingle();
  return data;
}

async function filesIn(bucket: string, group: string, asset: string): Promise<string[]> {
  const { data } = await admin.storage.from(bucket).list(`${group}/${asset}`);
  return (data ?? []).map((f) => f.name).sort();
}

const ALL = ["display.webp", "original.jpg", "thumb.webp"];

test("storePhoto writes three files and one row", async () => {
  const id = await storePhoto({ groupId: g.group, userId: member.id, eventId: g.event.id, caption: " Podium ", bytes });
  const asset = await row(id);
  expect(asset).toMatchObject({
    group_id: g.group, uploader_id: member.id, event_id: g.event.id, caption: "Podium",
    hidden: false, bucket: "media", width: 900, height: 600,
  });
  expect(await filesIn("media", g.group, id)).toEqual(ALL);
  expect(await visibleIds(g.users[0], g.group)).toEqual([id]);
});

test("an activity from another group is refused and nothing is stored", async () => {
  const [{ id: otherGroup }] = await sql`insert into public.groups (name) values ('Elsewhere') returning id`;
  await expect(
    storePhoto({ groupId: otherGroup, userId: member.id, eventId: g.event.id, bytes }),
  ).rejects.toThrow("invalid_input");
  expect((await admin.from("media_assets").select("id")).data).toEqual([]);
  expect((await admin.storage.from("media").list(otherGroup)).data).toEqual([]);
});

test("a failed row insert leaves no files behind", async () => {
  await expect(
    storePhoto({ groupId: g.group, userId: member.id, caption: "x".repeat(281), bytes }),
  ).rejects.toThrow();
  expect((await admin.from("media_assets").select("id")).data).toEqual([]);
  expect((await admin.storage.from("media").list(g.group)).data).toEqual([]);
});

test("a file that is not a photo stores nothing", async () => {
  await expect(
    storePhoto({ groupId: g.group, userId: member.id, bytes: Buffer.from("<html>not a photo</html>") }),
  ).rejects.toThrow("unsupported_image");
  expect((await admin.storage.from("media").list(g.group)).data).toEqual([]);
});

test("hiding a photo: the row is hidden, the files are in the vault, the old paths stop working", async () => {
  const id = await storePhoto({ groupId: g.group, userId: member.id, bytes });
  const before = await row(id);
  const oldLink = await g.users[0].client.storage.from("media").createSignedUrl(before.path_thumb, 600);
  expect((await fetch(oldLink.data!.signedUrl)).status).toBe(200);

  await setHidden(id, true);

  expect(await row(id)).toMatchObject({ hidden: true, bucket: "vault" });
  expect(await filesIn("media", g.group, id)).toEqual([]);
  expect(await filesIn("vault", g.group, id)).toEqual(ALL);
  expect(await visibleIds(g.users[0], g.group)).toEqual([]);
  // A link handed out before the move no longer leads anywhere.
  expect((await fetch(oldLink.data!.signedUrl)).ok).toBe(false);
  expect((await g.users[0].client.storage.from("media").createSignedUrl(before.path_thumb, 60)).error).not.toBeNull();
});

test("moving it back returns the files to the normal gallery", async () => {
  const id = await storePhoto({ groupId: g.group, userId: member.id, bytes });
  await setHidden(id, true);
  await setHidden(id, false);
  expect(await row(id)).toMatchObject({ hidden: false, bucket: "media" });
  expect(await filesIn("media", g.group, id)).toEqual(ALL);
  expect(await filesIn("vault", g.group, id)).toEqual([]);
  expect(await visibleIds(member, g.group)).toEqual([id]);
});

test("hiding twice, or finishing a move that was interrupted, ends in the same place", async () => {
  const id = await storePhoto({ groupId: g.group, userId: member.id, bytes });
  await setHidden(id, true);
  await setHidden(id, true);
  expect(await filesIn("vault", g.group, id)).toEqual(ALL);

  // Simulate a crash after the row was flipped back but before any file moved.
  await admin.from("media_assets").update({ hidden: false }).eq("id", id);
  await setHidden(id, false);
  expect(await row(id)).toMatchObject({ hidden: false, bucket: "media" });
  expect(await filesIn("media", g.group, id)).toEqual(ALL);
  expect(await filesIn("vault", g.group, id)).toEqual([]);
});

test("deleting removes the files and the row, hidden or not", async () => {
  const normal = await storePhoto({ groupId: g.group, userId: member.id, bytes });
  const hidden = await storePhoto({ groupId: g.group, userId: member.id, bytes });
  await setHidden(hidden, true);
  await deletePhoto(normal);
  await deletePhoto(hidden);
  expect((await admin.from("media_assets").select("id")).data).toEqual([]);
  expect(await filesIn("media", g.group, normal)).toEqual([]);
  expect(await filesIn("vault", g.group, hidden)).toEqual([]);
});

test("a hidden photo stored through the pipeline is visible only after unlocking", async () => {
  const id = await storePhoto({ groupId: g.group, userId: member.id, bytes });
  await setHidden(id, true);
  const outsider = await createUser("outsider@test.dev");
  await unlock(outsider, g.group);
  expect(await visibleIds(outsider, g.group)).toEqual([]); // unlocking does not make you a member
  await unlock(member, g.group);
  expect(await visibleIds(member, g.group)).toEqual([id]);
});
