import "server-only";
import { createClient } from "@/lib/supabase/server";

export type InvitationStatus = "active" | "used" | "expired" | "revoked";

/** One invitation as shown in the list. Status and date text are decided here, on the server. */
export type InvitationRow = {
  id: string;
  email: string | null;
  max_uses: number;
  uses: number;
  status: InvitationStatus;
  expiresLabel: string;
};

/** A group's invitations, newest first. RLS returns rows only to its owner and admins. */
export async function listInvitations(groupId: string, timezone: string): Promise<InvitationRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("group_invitations")
    .select("id, email, max_uses, uses, expires_at, revoked_at")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false });

  const now = Date.now();
  const formatDate = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });

  return (data ?? []).map((row) => {
    const status: InvitationStatus = row.revoked_at
      ? "revoked"
      : row.uses >= row.max_uses
        ? "used"
        : new Date(row.expires_at).getTime() <= now
          ? "expired"
          : "active";
    return {
      id: row.id,
      email: row.email,
      max_uses: row.max_uses,
      uses: row.uses,
      status,
      expiresLabel: formatDate.format(new Date(row.expires_at)),
    };
  });
}
