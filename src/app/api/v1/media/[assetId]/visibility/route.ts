import { NextResponse, type NextRequest } from "next/server";
import { visibleAsset } from "@/server/media/access";
import { setHidden } from "@/server/media/store";

/**
 * Moves a photo into the group's hidden gallery, or back. Body: `{ hidden: boolean }`.
 * Any member may hide a photo. Bringing one back requires having unlocked the hidden
 * gallery: without that, the photo cannot even be found here.
 */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/v1/media/[assetId]/visibility">) {
  const { assetId } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.hidden !== "boolean") {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const asset = await visibleAsset(assetId);
  if (!asset) return NextResponse.json({ error: "not_found" }, { status: 404 });

  try {
    await setHidden(asset.id, body.hidden);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "busy") {
      return NextResponse.json({ error: "busy" }, { status: 409 });
    }
    console.error("media move failed", error);
    return NextResponse.json({ error: "move_failed" }, { status: 500 });
  }
}
