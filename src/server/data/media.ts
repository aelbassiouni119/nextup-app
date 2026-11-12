import "server-only";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { Member } from "@/lib/types";
import { adminClient } from "@/server/admin";

const NORMAL_URL_SECONDS = 3600;
const HIDDEN_URL_SECONDS = 60;

/** A photo as the gallery screens use it. */
export type PhotoView = {
  id: string;
  eventId: string | null;
  caption: string | null;
  uploaderName: string;
  uploadedOn: string;
  width: number;
  height: number;
  thumbUrl: string | null;
  displayUrl: string | null;
  hidden: boolean;
  /** Whether the signed-in person may delete it or edit its caption. */
  mine: boolean;
};

type Row = {
  id: string;
  event_id: string | null;
  uploader_id: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
  path_thumb: string;
  path_display: string;
  hidden: boolean;
  bucket: "media" | "vault";
  created_at: string;
};

/**
 * Photos of a group, read as the signed-in person: hidden ones are only returned while
 * this device has the hidden gallery unlocked, whatever is asked for here.
 */
export async function listPhotos(input: {
  groupId: string;
  timezone: string;
  members: Member[];
  me: { id: string; canModerate: boolean };
  hidden: boolean;
  eventId?: string;
}): Promise<PhotoView[]> {
  const supabase = await createClient();
  let query = supabase
    .from("media_assets")
    .select("id, event_id, uploader_id, caption, width, height, path_thumb, path_display, hidden, bucket, created_at")
    .eq("group_id", input.groupId)
    .eq("hidden", input.hidden)
    .order("created_at", { ascending: false })
    .limit(500);
  if (input.eventId) query = query.eq("event_id", input.eventId);

  const rows = ((await query).data ?? []) as Row[];
  if (rows.length === 0) return [];

  // Normal photos are signed as the user (the storage rule checks membership again).
  // Hidden ones can only be signed by the server, and only reach this point when unlocked.
  const signer = input.hidden ? adminClient() : supabase;
  const bucket = input.hidden ? "vault" : "media";
  const seconds = input.hidden ? HIDDEN_URL_SECONDS : NORMAL_URL_SECONDS;
  const [thumbs, displays] = await Promise.all([
    signer.storage.from(bucket).createSignedUrls(rows.map((r) => r.path_thumb), seconds),
    signer.storage.from(bucket).createSignedUrls(rows.map((r) => r.path_display), seconds),
  ]);
  const urlOf = (list: typeof thumbs, path: string) => list.data?.find((d) => d.path === path)?.signedUrl ?? null;
  const name = (id: string | null) => input.members.find((m) => m.profile.id === id)?.profile.display_name ?? "A former member";

  return rows.map((row) => ({
    id: row.id,
    eventId: row.event_id,
    caption: row.caption,
    uploaderName: name(row.uploader_id),
    uploadedOn: formatDay(new Date(row.created_at), input.timezone),
    width: row.width ?? 1200,
    height: row.height ?? 900,
    thumbUrl: urlOf(thumbs, row.path_thumb),
    displayUrl: urlOf(displays, row.path_display),
    hidden: row.hidden,
    mine: row.uploader_id === input.me.id || input.me.canModerate,
  }));
}

export type Memory = {
  eventId: string;
  title: string;
  description: string | null;
  startsAt: string;
  location: string | null;
  organizerId: string | null;
  attended: number;
  photoCount: number;
  coverUrl: string | null;
};

/** Finished activities, newest first, with a cover picture taken from their normal photos. */
export async function listMemories(groupId: string): Promise<Memory[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("group_memories", { p_group: groupId });
  const rows = (data ?? []) as {
    event_id: string; title: string; description: string | null; starts_at: string; location: string | null;
    organizer_id: string | null; attended: number; photo_count: number; cover_path: string | null;
  }[];

  const covers = rows.map((r) => r.cover_path).filter((p): p is string => !!p);
  const signed = covers.length ? await supabase.storage.from("media").createSignedUrls(covers, NORMAL_URL_SECONDS) : { data: [] };

  return rows.map((r) => ({
    eventId: r.event_id,
    title: r.title,
    description: r.description,
    startsAt: r.starts_at,
    location: r.location,
    organizerId: r.organizer_id,
    attended: r.attended,
    photoCount: r.photo_count,
    coverUrl: signed.data?.find((d) => d.path === r.cover_path)?.signedUrl ?? null,
  }));
}

/** Activities a photo can be attached to: everything approved, newest first. */
export async function listAttachableEvents(groupId: string, timezone: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("events")
    .select("id, title, starts_at")
    .eq("group_id", groupId)
    .neq("status", "cancelled")
    .order("starts_at", { ascending: false })
    .limit(100);
  return (data ?? []).map((e) => ({ id: e.id as string, label: `${e.title} · ${formatDay(new Date(e.starts_at), timezone)}` }));
}
