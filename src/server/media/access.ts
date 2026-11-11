import "server-only";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** The signed-in user and their role in the group, or null when they are not a member. */
export async function memberOf(groupId: string) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  return data ? { userId: auth.user.id, role: data.role as "owner" | "admin" | "member" } : null;
}

/**
 * A photo as the signed-in user is allowed to see it. Read through Row Level Security, so
 * a hidden photo comes back as "not there" unless this person has unlocked the group.
 */
export async function visibleAsset(assetId: string) {
  if (!isUuid(assetId)) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("media_assets")
    .select("id, group_id, uploader_id, hidden, bucket, path_original, path_display, path_thumb")
    .eq("id", assetId)
    .maybeSingle();
  return data;
}
