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

  // Groups that went with them: their photo files go too, hidden ones included.
  for (const groupId of (left.data ?? []) as string[]) {
    for (const bucket of ["media", "vault"] as const) {
      await removeFolder(bucket, groupId).catch((problem) => console.error("could not remove files of deleted group", groupId, problem));
    }
  }

  // Their profile picture is theirs alone.
  await admin.storage.from("avatars").remove([`${userId}/avatar.webp`]);

  // Removing the sign-in removes the profile and, with it, passkeys, unlock sessions, push
  // devices, notifications, votes and requests (all tied to the profile).
  const removed = await admin.auth.admin.deleteUser(userId);
  if (removed.error) throw new Error("delete_failed");
}

/** Removes every file of a group from one bucket (files live at `<group>/<photo>/<file>`). */
async function removeFolder(bucket: "media" | "vault", groupId: string): Promise<void> {
  const storage = adminClient().storage.from(bucket);
  for (;;) {
    const { data: photos, error } = await storage.list(groupId, { limit: 100 });
    if (error) throw error;
    if (!photos || photos.length === 0) return;
    for (const photo of photos) {
      const { data: files, error: listError } = await storage.list(`${groupId}/${photo.name}`);
      if (listError) throw listError;
      // An entry with files is a photo's folder; an entry without is a file of its own.
      const paths = files?.length ? files.map((file) => `${groupId}/${photo.name}/${file.name}`) : [`${groupId}/${photo.name}`];
      const { error: removeError } = await storage.remove(paths);
      if (removeError) throw removeError;
    }
  }
}
