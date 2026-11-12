import "server-only";
import { adminClient } from "@/server/admin";

/**
 * Deletes a person's account. The full policy is in docs/account-deletion-policy.md.
 *
 * Refused (with "owner_required") while they own a group that has other members. Otherwise
 * they leave every group, their sign-in and personal records are removed, and photos they
 * uploaded stay in their groups without their name.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const admin = adminClient();

  const left = await admin.rpc("remove_from_all_groups", { p_user: userId });
  if (left.error) throw new Error(left.error.message === "owner_required" ? "owner_required" : "delete_failed");

  // Their profile picture is theirs alone.
  await admin.storage.from("avatars").remove([`${userId}/avatar.webp`]);

  // Removing the sign-in removes the profile and, with it, passkeys, unlock sessions, push
  // devices, notifications, votes and requests (all tied to the profile).
  const removed = await admin.auth.admin.deleteUser(userId);
  if (removed.error) throw new Error("delete_failed");
}
