import "server-only";
import { adminClient } from "@/server/admin";

/**
 * Everything the app holds that this person wrote or that is about them alone.
 * Nothing written by anyone else is included: no other people's votes, reasons, emails or
 * photos. Hidden photos appear only as a number.
 */
export async function exportAccount(userId: string) {
  const admin = adminClient();
  const own = <T extends string>(table: string, columns: T, column = "user_id") =>
    admin.from(table).select(columns).eq(column, userId);

  const [profile, memberships, proposals, votes, absences, attendance, ideas, favorites, photos, notifications, passkeys, preferences] =
    await Promise.all([
      admin.from("profiles").select("email, display_name, bio, created_at").eq("id", userId).maybeSingle(),
      own("group_members", "role, joined_at, groups (name)"),
      own("activity_proposals", "title, description, starts_at, location, status, created_at", "author_id"),
      own("ballot_votes", "choice, updated_at, ballots (kind)"),
      own("absence_requests", "reason, status, created_at, events (title)"),
      own("event_attendees", "status, method, events (title, starts_at)"),
      own("activity_ideas", "title, description, link, location, created_at", "author_id"),
      own("idea_favorites", "created_at, activity_ideas (title)"),
      own("media_assets", "caption, hidden, created_at, events (title)", "uploader_id"),
      // Without their text: a notification can quote other people (a name, an absence reason).
      own("notifications", "kind, created_at, read_at"),
      own("vault_credentials", "device_name, created_at, last_used_at"),
      admin.from("notification_preferences").select("push_enabled, quiet_start, quiet_end, timezone, muted_kinds").eq("user_id", userId).maybeSingle(),
    ]);

  type Photo = { caption: string | null; hidden: boolean; created_at: string; events: { title: string } | null };
  const allPhotos = (photos.data ?? []) as unknown as Photo[];

  return {
    exported_at: new Date().toISOString(),
    profile: profile.data,
    groups: (memberships.data ?? []).map((m) => ({
      name: (m.groups as unknown as { name: string } | null)?.name,
      role: m.role,
      joined_at: m.joined_at,
    })),
    proposals: proposals.data ?? [],
    votes: (votes.data ?? []).map((v) => ({
      about: (v.ballots as unknown as { kind: string } | null)?.kind,
      choice: v.choice ? "yes" : "no",
      at: v.updated_at,
    })),
    absence_requests: (absences.data ?? []).map((a) => ({
      activity: (a.events as unknown as { title: string } | null)?.title,
      reason: a.reason,
      status: a.status,
      at: a.created_at,
    })),
    attendance: (attendance.data ?? []).map((a) => ({
      activity: (a.events as unknown as { title: string; starts_at: string } | null)?.title,
      date: (a.events as unknown as { title: string; starts_at: string } | null)?.starts_at,
      status: a.status,
      recorded_by: a.method,
    })),
    ideas: ideas.data ?? [],
    favorite_ideas: (favorites.data ?? []).map((f) => (f.activity_ideas as unknown as { title: string } | null)?.title),
    photos: {
      note: "Photo files are not part of this export; download them from the gallery.",
      uploaded: allPhotos.filter((p) => !p.hidden).map((p) => ({ caption: p.caption, activity: p.events?.title ?? null, at: p.created_at })),
      hidden_count: allPhotos.filter((p) => p.hidden).length,
    },
    notifications: notifications.data ?? [],
    hidden_gallery_devices: passkeys.data ?? [],
    notification_settings: preferences.data,
  };
}
