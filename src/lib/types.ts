export type Role = "owner" | "admin" | "member";

export type Profile = {
  id: string;
  email: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
};

export type Group = {
  id: string;
  name: string;
  description: string | null;
  timezone: string;
  currency: string;
  created_at: string;
  loop_started_at: string | null;
  week_start_dow: number;
  week_start_time: string;
  proposal_deadline_hours: number;
  voting_hours: number;
  resubmit_hours: number;
  suspension_days: number;
  shared_album_url: string | null;
};

export type Member = { role: Role; joined_at: string; profile: Profile; avatarUrl: string | null };

export function canManage(role: Role): boolean {
  return role === "owner" || role === "admin";
}
