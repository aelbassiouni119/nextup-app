import { NextResponse } from "next/server";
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

  await deletePhoto(asset.id);
  return NextResponse.json({ ok: true });
}
