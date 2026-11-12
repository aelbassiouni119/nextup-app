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

/** Files of one photo that are currently in a bucket. Throws if the bucket cannot be read. */
async function filesIn(bucket: Bucket, groupId: string, assetId: string): Promise<string[]> {
  const folder = `${groupId}/${assetId}`;
  const { data, error } = await adminClient().storage.from(bucket).list(folder);
  if (error) throw new Error("move_failed");
  return (data ?? []).map((file) => `${folder}/${file.name}`);
}

/** Runs `work` while holding the photo's move lock. Throws "busy" if another move or delete holds it. */
async function withMoveLock<T>(assetId: string, work: () => Promise<T>): Promise<T> {
  const admin = adminClient();
  const { data: claimed, error } = await admin.rpc("claim_media_move", { p_asset: assetId });
  if (error) throw new Error("move_failed");
  if (claimed !== true) throw new Error("busy");
  try {
    return await work();
  } finally {
    await admin.rpc("release_media_move", { p_asset: assetId });
  }
}

/** Moves every file of the photo that is still in `source` over to `target`. */
async function moveFiles(groupId: string, assetId: string, source: Bucket, target: Bucket): Promise<void> {
  const admin = adminClient();
  for (const path of await filesIn(source, groupId, assetId)) {
    const file = path.split("/").pop() as (typeof FILES)[number];
    const { data: blob, error: readError } = await admin.storage.from(source).download(path);
    if (readError || !blob) throw new Error("move_failed");
    const { error: writeError } = await admin.storage.from(target).upload(path, Buffer.from(await blob.arrayBuffer()), {
      contentType: CONTENT_TYPE[file] ?? "application/octet-stream",
      upsert: true,
      // Hidden files must not linger in browser or proxy caches.
      cacheControl: target === "vault" ? "0" : "3600",
    });
    if (writeError) throw new Error("move_failed");
    const { error: removeError } = await admin.storage.from(source).remove([path]);
    if (removeError) throw new Error("move_failed");
  }
  // Only a source that is verifiably empty counts as moved.
  if ((await filesIn(source, groupId, assetId)).length > 0) throw new Error("move_failed");
}

/**
 * Moves a photo into the hidden gallery or back.
 *
 * The row is flipped first, so the photo disappears from every normal query at once. Then
 * the files change bucket and their old location is emptied, which also kills any link that
 * was handed out before. `bucket` is only updated once the old location is verifiably empty;
 * if anything fails on the way, the row keeps saying where the files really are and
 * `reconcileMoves` finishes the job later.
 */
export async function setHidden(assetId: string, hidden: boolean): Promise<void> {
  const admin = adminClient();
  const { data: asset } = await admin.from("media_assets").select("id, group_id").eq("id", assetId).maybeSingle();
  if (!asset) throw new Error("forbidden");

  const target: Bucket = hidden ? "vault" : "media";
  const source: Bucket = hidden ? "media" : "vault";

  await withMoveLock(assetId, async () => {
    const flipped = await admin.from("media_assets").update({ hidden }).eq("id", assetId);
    if (flipped.error) throw new Error("move_failed");

    await moveFiles(asset.group_id, assetId, source, target);

    const settled = await admin.from("media_assets").update({ bucket: target }).eq("id", assetId);
    if (settled.error) throw new Error("move_failed");
  });
}

/**
 * Finishes moves that were interrupted: photos whose row says "hidden" while their files
 * are not (yet) recorded as being in the vault, or the other way round. Safe to run any
 * time; returns how many it completed.
 */
export async function reconcileMoves(): Promise<number> {
  const admin = adminClient();
  const { data } = await admin
    .from("media_assets")
    .select("id, hidden, bucket")
    .or("and(hidden.eq.true,bucket.eq.media),and(hidden.eq.false,bucket.eq.vault)")
    .limit(50);

  let repaired = 0;
  for (const row of data ?? []) {
    try {
      await setHidden(row.id, row.hidden);
      repaired += 1;
    } catch (error) {
      console.error("media reconcile failed", row.id, error);
    }
  }
  return repaired;
}

/**
 * Deletes a photo's files (wherever a move may have left them) and then its row.
 * The row only goes once both buckets are verifiably empty, so a failure never leaves
 * files that nothing points to.
 */
export async function deletePhoto(assetId: string): Promise<void> {
  const admin = adminClient();
  const { data: asset } = await admin.from("media_assets").select("id, group_id").eq("id", assetId).maybeSingle();
  if (!asset) return;

  await withMoveLock(assetId, async () => {
    for (const bucket of ["media", "vault"] as const) {
      const paths = await filesIn(bucket, asset.group_id, assetId);
      if (paths.length === 0) continue;
      const { error } = await admin.storage.from(bucket).remove(paths);
      if (error) throw new Error("delete_failed");
      if ((await filesIn(bucket, asset.group_id, assetId)).length > 0) throw new Error("delete_failed");
    }
    const { error } = await admin.from("media_assets").delete().eq("id", assetId);
    if (error) throw new Error("delete_failed");
  });
}
