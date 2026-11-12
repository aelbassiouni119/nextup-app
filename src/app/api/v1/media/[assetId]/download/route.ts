import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { visibleAsset } from "@/server/media/access";

/**
 * Sends the browser to a short-lived download link for a normal photo's full-size copy.
 * Hidden photos are downloaded through the vault endpoint instead.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/v1/media/[assetId]/download">) {
  const { assetId } = await params;
  const asset = await visibleAsset(assetId);
  if (!asset || asset.hidden) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const supabase = await createClient();
  const { data } = await supabase.storage.from("media").createSignedUrl(asset.path_original, 60, { download: "next-up-photo.jpg" });
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
