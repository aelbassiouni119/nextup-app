import { NextResponse } from "next/server";
import { adminClient } from "@/server/admin";
import { memberOf, visibleAsset } from "@/server/media/access";
import { deletePhoto } from "@/server/media/store";

/** Deletes a photo. Allowed for whoever uploaded it and for the group's owner and admins. */
export async function DELETE(_request: Request, { params }: RouteContext<"/api/v1/media/[assetId]">) {
  const { assetId } = await params;
  const asset = await visibleAsset(assetId);
  if (!asset) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const member = await memberOf(asset.group_id);
  const allowed = member && (asset.uploader_id === member.userId || member.role !== "member");
  if (!allowed) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  try {
    await deletePhoto(asset.id);
  } catch (error) {
    const busy = error instanceof Error && error.message === "busy";
    if (!busy) console.error("media delete failed", error);
    return NextResponse.json({ error: busy ? "busy" : "delete_failed" }, { status: busy ? 409 : 500 });
  }

  // Removing someone else's photo is a moderation act: keep a record of who did it.
  if (asset.uploader_id !== member.userId) {
    await adminClient().from("audit_log").insert({
      group_id: asset.group_id,
      actor_id: member.userId,
      action: "photo.removed_by_admin",
      target: { asset_id: asset.id, uploader_id: asset.uploader_id },
    });
  }
  return NextResponse.json({ ok: true });
}
