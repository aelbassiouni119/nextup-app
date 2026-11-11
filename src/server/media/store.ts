import "server-only";
import { randomUUID } from "node:crypto";
import { adminClient } from "@/server/admin";
import { processPhoto } from "./process";

/**
 * Storing, hiding and deleting photos. Everything here uses the service role, so each
 * caller (an API route) must first check that the signed-in person is allowed to do it.
 */

type Bucket = "media" | "vault";
const FILES = ["original.jpg", "display.webp", "thumb.webp"] as const;
const CONTENT_TYPE: Record<(typeof FILES)[number], string> = {
  "original.jpg": "image/jpeg",
  "display.webp": "image/webp",
  "thumb.webp": "image/webp",
};

const pathsFor = (groupId: string, assetId: string) => FILES.map((file) => `${groupId}/${assetId}/${file}`);

export type NewPhoto = { groupId: string; userId: string; eventId?: string | null; caption?: string | null; bytes: Buffer };

/** Processes and stores one photo in the normal gallery. Returns the new photo's id. */
export async function storePhoto(input: NewPhoto): Promise<string> {
  const admin = adminClient();

  if (input.eventId) {
    const { data: event } = await admin.from("events").select("group_id").eq("id", input.eventId).maybeSingle();
    if (!event || event.group_id !== input.groupId) throw new Error("invalid_input");
  }

  const photo = await processPhoto(input.bytes);
  const assetId = randomUUID();
  const [original, display, thumb] = pathsFor(input.groupId, assetId);
  const uploads: [string, Buffer][] = [
    [original, photo.original],
    [display, photo.display],
    [thumb, photo.thumb],
  ];

  // Whatever goes wrong from here on, no file is left behind without a row, and no row
  // without its files.
  const cleanUp = () => admin.storage.from("media").remove(uploads.map(([path]) => path));

  for (const [path, body] of uploads) {
    const file = path.split("/").pop() as (typeof FILES)[number];
    const { error } = await admin.storage.from("media").upload(path, body, { contentType: CONTENT_TYPE[file], cacheControl: "3600" });
    if (error) {
      await cleanUp();
      throw new Error("upload_failed");
    }
  }

  const { error } = await admin.from("media_assets").insert({
    id: assetId,
    group_id: input.groupId,
    event_id: input.eventId ?? null,
    uploader_id: input.userId,
    path_original: original,
    path_display: display,
    path_thumb: thumb,
    width: photo.width,
    height: photo.height,
    size_bytes: photo.original.length,
    caption: input.caption?.trim() || null,
  });
  if (error) {
    await cleanUp();
    throw new Error(error.code === "23514" ? "invalid_input" : "upload_failed");
  }

  return assetId;
}

/**
 * Moves a photo into the hidden gallery or back.
 *
 * The row is flipped first, so the photo disappears from every normal query at once. Then
 * the files change bucket, and their old location is emptied, which also kills any link
 * that was handed out before. Running it again after an interruption finishes the job.
 */
export async function setHidden(assetId: string, hidden: boolean): Promise<void> {
  const admin = adminClient();
  const { data: asset } = await admin.from("media_assets").select("id, group_id").eq("id", assetId).maybeSingle();
  if (!asset) throw new Error("forbidden");

  const target: Bucket = hidden ? "vault" : "media";
  const source: Bucket = hidden ? "media" : "vault";

  const flipped = await admin.from("media_assets").update({ hidden }).eq("id", assetId);
  if (flipped.error) throw new Error("move_failed");

  for (const path of pathsFor(asset.group_id, assetId)) {
    const { data: blob } = await admin.storage.from(source).download(path);
    if (!blob) continue; // already moved by an earlier, interrupted run
    const file = path.split("/").pop() as (typeof FILES)[number];
    const body = Buffer.from(await blob.arrayBuffer());
    const { error } = await admin.storage.from(target).upload(path, body, { contentType: CONTENT_TYPE[file], upsert: true });
    if (error) throw new Error("move_failed");
    await admin.storage.from(source).remove([path]);
  }

  await admin.from("media_assets").update({ bucket: target }).eq("id", assetId);
}

/** Deletes a photo's files (wherever a move may have left them) and its row. */
export async function deletePhoto(assetId: string): Promise<void> {
  const admin = adminClient();
  const { data: asset } = await admin.from("media_assets").select("id, group_id").eq("id", assetId).maybeSingle();
  if (!asset) return;

  const paths = pathsFor(asset.group_id, assetId);
  await admin.storage.from("media").remove(paths);
  await admin.storage.from("vault").remove(paths);
  await admin.from("media_assets").delete().eq("id", assetId);
}
