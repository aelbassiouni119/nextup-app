import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/server/media/access";

/**
 * What the organizer's check-in screen shows right now: the current code as a QR image and
 * as six digits, and who has checked in. Called every few seconds by that screen.
 * The database decides who may ask (the event's organizer, the group's owner and admins).
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!isUuid(body?.sessionId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_checkin_challenge", { p_session: body.sessionId });
  if (error) {
    const closed = error.message === "checkin_closed";
    return NextResponse.json({ error: closed ? "checkin_closed" : "forbidden" }, { status: closed ? 409 : 403 });
  }
  const challenge = data[0] as { token: string; short_code: string; expires_at: string };

  const { data: session } = await supabase.from("checkin_sessions").select("event_id").eq("id", body.sessionId).single();
  const { data: attendees } = await supabase
    .from("event_attendees")
    .select("user_id, status, method")
    .eq("event_id", session!.event_id);

  const url = `${process.env.NEXT_PUBLIC_APP_URL}/checkin/${challenge.token}`;
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });

  return NextResponse.json(
    { qr, shortCode: challenge.short_code, expiresAt: challenge.expires_at, attendees: attendees ?? [] },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
