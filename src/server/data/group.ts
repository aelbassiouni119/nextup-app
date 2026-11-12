import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { Group, Member, Profile, Role } from "@/lib/types";

const AVATAR_URL_SECONDS = 3600;

/** The signed-in user's profile. Redirects to sign-in when there is no session. */
export const getMe = cache(async (): Promise<Profile & { avatarUrl: string | null }> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/sign-in");

  const { data } = await supabase
    .from("profiles")
    .select("id, email, display_name, bio, avatar_path")
    .eq("id", auth.user.id)
    .single();
  if (!data) redirect("/sign-in");

  const [avatarUrl] = await signAvatars([data.avatar_path]);
  return { ...data, avatarUrl };
});

/** Every group the signed-in user belongs to, oldest membership first. */
export const getMyGroups = cache(async (): Promise<(Group & { role: Role })[]> => {
  const me = await getMe();
  const supabase = await createClient();
  const { data } = await supabase
    .from("group_members")
    .select("role, joined_at, groups (id, name, description, timezone, currency, created_at, loop_started_at, week_start_dow, week_start_time, proposal_deadline_hours, voting_hours, resubmit_hours, suspension_days, shared_album_url)")
    .eq("user_id", me.id)
    .order("joined_at");

  return (data ?? []).map((row) => ({
    ...(row.groups as unknown as Group),
    role: row.role as Role,
  }));
});

/**
 * One group as seen by the signed-in user, with its members.
 * A group the user is not in is indistinguishable from one that does not exist: both 404.
 */
export const getGroupContext = cache(async (groupId: string) => {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(groupId);
  if (!isUuid) notFound();

  const [me, groups] = await Promise.all([getMe(), getMyGroups()]);
  const group = groups.find((g) => g.id === groupId);
  if (!group) notFound();

  const supabase = await createClient();
  const { data } = await supabase
    .from("group_members")
    .select("role, joined_at, profiles (id, email, display_name, bio, avatar_path)")
    .eq("group_id", groupId)
    .order("joined_at");

  const rows = data ?? [];
  const urls = await signAvatars(rows.map((r) => (r.profiles as unknown as Profile).avatar_path));
  const members: Member[] = rows.map((row, i) => ({
    role: row.role as Role,
    joined_at: row.joined_at,
    profile: row.profiles as unknown as Profile,
    avatarUrl: urls[i],
  }));

  return { me, group, role: group.role, groups, members };
});

/** Short-lived URLs for private avatar files. Storage policy decides who may get one. */
async function signAvatars(paths: (string | null)[]): Promise<(string | null)[]> {
  const present = paths.filter((p): p is string => !!p);
  if (present.length === 0) return paths.map(() => null);

  const supabase = await createClient();
  const { data } = await supabase.storage.from("avatars").createSignedUrls(present, AVATAR_URL_SECONDS);
  const byPath = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
  return paths.map((p) => (p ? (byPath.get(p) ?? null) : null));
}
