import { NextResponse } from "next/server";
import { eventToIcs } from "@/lib/ics";
import { createClient } from "@/lib/supabase/server";

/**
 * Downloads one event as a calendar file.
 * The event is read as the signed-in user, so the database decides whether they may see it.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/v1/events/[eventId]/ics">) {
  const { eventId } = await params;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId);
  if (!isUuid) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const supabase = await createClient();
  const { data: event } = await supabase
    .from("events")
    .select("id, group_id, title, description, location, starts_at, ends_at, status")
    .eq("id", eventId)
    .maybeSingle();

  if (!event || event.status === "cancelled") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const ics = eventToIcs({
    id: event.id,
    title: event.title,
    description: event.description,
    location: event.location,
    startsAt: new Date(event.starts_at),
    endsAt: event.ends_at ? new Date(event.ends_at) : null,
    url: `${process.env.NEXT_PUBLIC_APP_URL}/g/${event.group_id}/events/${event.id}`,
  });
  const slug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";

  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
