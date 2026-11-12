import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Registers this device for push for the signed-in person. Body: a PushSubscription as JSON, plus `label`. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: body?.endpoint,
    p_p256dh: body?.keys?.p256dh,
    p_auth: body?.keys?.auth,
    p_label: typeof body?.label === "string" ? body.label : null,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/** Removes this device. Body: `{ endpoint }`. */
export async function DELETE(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const supabase = await createClient();
  await supabase.rpc("delete_push_subscription", { p_endpoint: body?.endpoint ?? "" });
  return NextResponse.json({ ok: true });
}
