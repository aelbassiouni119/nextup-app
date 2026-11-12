import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/server/admin";
import { visibleAsset } from "@/server/media/access";
import { unauthenticated } from "@/server/vault/respond";
import { getCaller, touchSession } from "@/server/vault/webauthn";

const HIDDEN_URL_SECONDS = 60;
const SIZES = { thumb: "path_thumb", display: "path_display", original: "path_original" } as const;

/**
 * A 60-second link to one hidden photo. The photo is first read as the signed-in person,
 * which only succeeds while this device has the group's hidden gallery unlocked.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/v1/vault/media/[assetId]/url">) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const { assetId } = await params;
  const size = request.nextUrl.searchParams.get("size") as keyof typeof SIZES | null;
  if (!size || !(size in SIZES)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const asset = await visibleAsset(assetId);
  if (!asset || !asset.hidden) return NextResponse.json({ error: "vault_locked" }, { status: 423 });

  // Looking at photos counts as using the gallery: keep it open a little longer.
  await touchSession(caller, asset.group_id);

  const path = asset[SIZES[size]];
  const { data } = await adminClient()
    .storage.from(asset.bucket)
    .createSignedUrl(path, HIDDEN_URL_SECONDS, size === "original" ? { download: "photo.jpg" } : undefined);
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({ url: data.signedUrl }, { headers: { "Cache-Control": "private, no-store" } });
}
