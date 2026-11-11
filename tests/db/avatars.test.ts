import { beforeAll, expect, test } from "vitest";
import { buildWorld, type World } from "./fixtures";
import { admin } from "./helpers";

let w: World;
let path: string;

beforeAll(async () => {
  w = await buildWorld();
  path = `${w.A.id}/avatar.webp`;
  await admin.storage.from("avatars").remove([path]);
  const { error } = await admin.storage
    .from("avatars")
    .upload(path, Buffer.from("fake-image-bytes"), { contentType: "image/webp", upsert: true });
  if (error) throw error;
});

test("the avatars bucket is private", async () => {
  const { data } = await admin.storage.getBucket("avatars");
  expect(data?.public).toBe(false);
});

test("a group-mate can sign a URL for a member avatar", async () => {
  const { data, error } = await w.B.client.storage.from("avatars").createSignedUrl(path, 60);
  expect(error).toBeNull();
  expect((await fetch(data!.signedUrl)).status).toBe(200);
});

test("a stranger cannot sign a URL for it", async () => {
  const { data, error } = await w.C.client.storage.from("avatars").createSignedUrl(path, 60);
  expect(error).not.toBeNull();
  expect(data).toBeNull();
});

test("the file cannot be fetched without a signed URL", async () => {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const response = await fetch(`${base}/storage/v1/object/public/avatars/${path}`);
  expect(response.ok).toBe(false);
});

test("a client cannot upload into the avatars bucket directly, even to their own folder", async () => {
  const { error } = await w.B.client.storage
    .from("avatars")
    .upload(`${w.B.id}/avatar.webp`, Buffer.from("x"), { contentType: "image/webp" });
  expect(error).not.toBeNull();
});

test("a client cannot delete or overwrite someone's avatar", async () => {
  await w.B.client.storage.from("avatars").remove([path]);
  const overwrite = await w.B.client.storage
    .from("avatars")
    .upload(path, Buffer.from("y"), { contentType: "image/webp", upsert: true });
  expect(overwrite.error).not.toBeNull();
  const { data } = await admin.storage.from("avatars").download(path);
  expect(await data!.text()).toBe("fake-image-bytes");
});
