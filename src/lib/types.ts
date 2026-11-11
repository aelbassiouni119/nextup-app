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
};

export type Member = { role: Role; joined_at: string; profile: Profile; avatarUrl: string | null };

export function canManage(role: Role): boolean {
  return role === "owner" || role === "admin";
}
