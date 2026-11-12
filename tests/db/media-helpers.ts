import { randomUUID } from "node:crypto";
import { admin, sql, type TestUser } from "./helpers";

export type Asset = { id: string; paths: { original: string; display: string; thumb: string } };

/** Inserts a photo row and three small files directly, bypassing the upload pipeline. */
export async function insertAsset(
  group: string,
  uploader: TestUser,
  options: { hidden?: boolean; event?: string | null; caption?: string } = {},
): Promise<Asset> {
  const id = randomUUID();
  const bucket = options.hidden ? "vault" : "media";
  const paths = {
    original: `${group}/${id}/original.jpg`,
    display: `${group}/${id}/display.webp`,
    thumb: `${group}/${id}/thumb.webp`,
  };
  for (const path of Object.values(paths)) {
    const { error } = await admin.storage.from(bucket).upload(path, Buffer.from(`bytes of ${path}`), {
      contentType: path.endsWith(".jpg") ? "image/jpeg" : "image/webp",
      upsert: true,
    });
    if (error) throw error;
  }
  const { error } = await admin.from("media_assets").insert({
    id,
    group_id: group,
    event_id: options.event ?? null,
    uploader_id: uploader.id,
    hidden: !!options.hidden,
    bucket,
    path_original: paths.original,
    path_display: paths.display,
    path_thumb: paths.thumb,
    width: 100,
    height: 80,
    size_bytes: 1234,
    caption: options.caption ?? null,
  });
  if (error) throw error;
  return { id, paths };
}

/** The id of the sign-in session behind a test user's client (the `session_id` claim of its token). */
export async function sessionIdOf(user: TestUser): Promise<string> {
  const { data } = await user.client.auth.getSession();
  const payload = JSON.parse(Buffer.from(data.session!.access_token.split(".")[1], "base64url").toString());
  return payload.session_id;
}

/**
 * Gives the user's current sign-in session a live unlock for the group, lasting `minutes`
 * on the database clock.
 */
export async function unlock(user: TestUser, group: string, minutes = 5): Promise<void> {
  const session = await sessionIdOf(user);
  await sql`
    insert into public.vault_unlock_sessions (user_id, group_id, session_id, started_at, expires_at)
    values (${user.id}, ${group}, ${session}, public.app_now(), public.app_now() + make_interval(mins => ${minutes}))
    on conflict (user_id, group_id, session_id) do update
      set started_at = excluded.started_at, expires_at = excluded.expires_at`;
}

/** Empties both photo buckets, so files from an earlier test cannot make a later one pass. */
export async function clearBuckets(): Promise<void> {
  for (const bucket of ["media", "vault"]) {
    const { data: folders } = await admin.storage.from(bucket).list("", { limit: 1000 });
    for (const folder of folders ?? []) {
      const { data: assets } = await admin.storage.from(bucket).list(folder.name, { limit: 1000 });
      for (const asset of assets ?? []) {
        const prefix = `${folder.name}/${asset.name}`;
        const { data: files } = await admin.storage.from(bucket).list(prefix, { limit: 100 });
        if (files?.length) await admin.storage.from(bucket).remove(files.map((f) => `${prefix}/${f.name}`));
      }
    }
  }
}

export const visibleIds = async (user: TestUser, group: string): Promise<string[]> => {
  const { data } = await user.client.from("media_assets").select("id").eq("group_id", group).order("created_at");
  return (data ?? []).map((row) => row.id);
};
