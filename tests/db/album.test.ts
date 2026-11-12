import { beforeEach, expect, test } from "vitest";
import { admin, createUser, expectError } from "./helpers";
import { groupOf, type Loop } from "./loop";

let g: Loop;

beforeEach(async () => {
  g = await groupOf(3);
});

const set = (user: number, url: string | null) => g.users[user].client.rpc("set_shared_album", { p_group: g.group, p_url: url });
const stored = async () => (await admin.from("groups").select("shared_album_url").eq("id", g.group).single()).data!.shared_album_url;

test("an owner or admin stores the group's Apple Shared Album link; members can read it", async () => {
  expect((await set(0, "  https://www.icloud.com/sharedalbum/#B0aGWZuqDGXYZ  ")).error).toBeNull();
  expect(await stored()).toBe("https://www.icloud.com/sharedalbum/#B0aGWZuqDGXYZ");
  const seen = await g.users[2].client.from("groups").select("shared_album_url").eq("id", g.group);
  expect(seen.data).toEqual([{ shared_album_url: "https://www.icloud.com/sharedalbum/#B0aGWZuqDGXYZ" }]);
  const log = await admin.from("audit_log").select("action").eq("group_id", g.group).eq("action", "album.link_changed");
  expect(log.data).toHaveLength(1);
});

test("only links to iCloud over https are accepted", async () => {
  for (const good of [
    "https://www.icloud.com/sharedalbum/#B0aG",
    "https://icloud.com/sharedalbum/#B0aG",
    "https://share.icloud.com/photos/0abc",
  ]) {
    expect((await set(0, good)).error, good).toBeNull();
  }
  for (const bad of [
    "http://www.icloud.com/sharedalbum/#B0aG",
    "javascript:alert(1)",
    "https://evil.example/www.icloud.com",
    "https://www.icloud.com.evil.example/sharedalbum",
    "https://notICloud.com/album",
    "https://icloud.com@evil.example/album",
    "https://www.icloud.com:8443/album",
    "https://www.icloud.com/album\nhttps://evil.example",
    "icloud album",
    `https://www.icloud.com/${"x".repeat(500)}`,
  ]) {
    await expectError(set(0, bad), "invalid_input");
  }
  expect(await stored()).toBe("https://share.icloud.com/photos/0abc"); // the last good one is untouched
});

test("an empty value removes the link", async () => {
  await set(0, "https://www.icloud.com/sharedalbum/#B0aG");
  expect((await set(0, "  ")).error).toBeNull();
  expect(await stored()).toBeNull();
  await set(0, "https://www.icloud.com/sharedalbum/#B0aG");
  expect((await set(0, null)).error).toBeNull();
  expect(await stored()).toBeNull();
});

test("members and outsiders cannot change it", async () => {
  await expectError(set(1, "https://www.icloud.com/sharedalbum/#B0aG"), "forbidden");
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("set_shared_album", { p_group: g.group, p_url: "https://www.icloud.com/x" }), "forbidden");
});
