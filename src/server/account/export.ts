import "server-only";
import { adminClient } from "@/server/admin";

/**
 * Everything the app holds that this person wrote or that is about them alone.
 * Nothing written by anyone else is included: no other people's votes, reasons, emails or
 * photos. Hidden photos appear only as a number.
 */
const PAGE = 1000;

export async function exportAccount(userId: string) {
  const admin = adminClient();
  /**
   * Every row of a table that belongs to this person. Read page by page (the API returns at
   * most 1000 rows at a time) and failing loudly: an export must not be silently incomplete.
   */
  const own = async (table: string, columns: string, column: string, ...orderBy: string[]) => {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += PAGE) {
      let query = admin.from(table).select(columns).eq(column, userId);
      for (const key of orderBy) query = query.order(key);
      const { data, error } = await query.range(from, from + PAGE - 1);
      if (error) throw new Error(`export failed reading ${table}: ${error.message}`);
      rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
      if (!data || data.length < PAGE) return rows;
    }
  };

  const [profile, memberships, proposals, votes, absences, attendance, ideas, favorites, photos, notifications, passkeys, preferences] =
    await Promise.all([
      admin.from("profiles").select("email, display_name, bio, created_at").eq("id", userId).maybeSingle(),
      own("group_members", "role, joined_at, groups (name)", "user_id", "group_id"),
      own("activity_proposals", "title, description, starts_at, location, status, created_at", "author_id", "created_at", "id"),
      own("ballot_votes", "choice, updated_at, ballots (kind)", "user_id", "ballot_id"),
      own("absence_requests", "reason, status, created_at, events (title)", "user_id", "created_at", "id"),
      own("event_attendees", "status, method, events (title, starts_at)", "user_id", "event_id"),
      own("activity_ideas", "title, description, link, location, created_at", "author_id", "created_at", "id"),
      own("idea_favorites", "created_at, activity_ideas (title)", "user_id", "idea_id"),
      own("media_assets", "caption, hidden, created_at, events (title)", "uploader_id", "created_at", "id"),
      // Without their text: a notification can quote other people (a name, an absence reason).
      own("notifications", "kind, created_at, read_at", "user_id", "created_at", "id"),
      own("vault_credentials", "device_name, created_at, last_used_at", "user_id", "created_at", "id"),
      admin.from("notification_preferences").select("push_enabled, quiet_start, quiet_end, timezone, muted_kinds").eq("user_id", userId).maybeSingle(),
    ]);
  if (profile.error || preferences.error) throw new Error("export failed reading the profile");

  type Photo = { caption: string | null; hidden: boolean; created_at: string; events: { title: string } | null };
  const allPhotos = photos as unknown as Photo[];

  return {
    exported_at: new Date().toISOString(),
    profile: profile.data,
    groups: memberships.map((m) => ({
      name: (m.groups as unknown as { name: string } | null)?.name,
      role: m.role,
      joined_at: m.joined_at,
    })),
    proposals: proposals,
    votes: votes.map((v) => ({
      about: (v.ballots as unknown as { kind: string } | null)?.kind,
      choice: v.choice ? "yes" : "no",
      at: v.updated_at,
    })),
    absence_requests: absences.map((a) => ({
      activity: (a.events as unknown as { title: string } | null)?.title,
      reason: a.reason,
      status: a.status,
      at: a.created_at,
    })),
    attendance: attendance.map((a) => ({
      activity: (a.events as unknown as { title: string; starts_at: string } | null)?.title,
      date: (a.events as unknown as { title: string; starts_at: string } | null)?.starts_at,
      status: a.status,
      recorded_by: a.method,
    })),
    ideas: ideas,
    favorite_ideas: favorites.map((f) => (f.activity_ideas as unknown as { title: string } | null)?.title),
    photos: {
      note: "Photo files are not part of this export; download them from the gallery.",
      uploaded: allPhotos.filter((p) => !p.hidden).map((p) => ({ caption: p.caption, activity: p.events?.title ?? null, at: p.created_at })),
      hidden_count: allPhotos.filter((p) => p.hidden).length,
    },
    notifications: notifications,
    hidden_gallery_devices: passkeys,
    notification_settings: preferences.data,
  };
}
