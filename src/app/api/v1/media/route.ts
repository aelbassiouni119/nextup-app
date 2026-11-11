import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/server/admin";
import { isUuid, memberOf } from "@/server/media/access";
import { PHOTO_MAX_BYTES } from "@/server/media/process";
import { storePhoto } from "@/server/media/store";

const UPLOADS_PER_WINDOW = 60;
const WINDOW_SECONDS = 600;

const STATUS: Record<string, number> = {
  file_too_large: 413,
  unsupported_image: 415,
  invalid_input: 400,
};

/** Uploads one photo to a group's gallery. Multipart: `file`, `groupId`, optional `eventId`, `caption`. */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const groupId = form?.get("groupId");
  const eventId = form?.get("eventId");
  const caption = form?.get("caption");

  if (!(file instanceof File) || !isUuid(groupId) || (eventId && !isUuid(eventId))) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const member = await memberOf(groupId);
  if (!member) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  if (file.size > PHOTO_MAX_BYTES) return NextResponse.json({ error: "file_too_large" }, { status: 413 });

  const { data: allowed } = await adminClient().rpc("check_rate_limit", {
    p_key: `upload:${member.userId}`,
    p_max: UPLOADS_PER_WINDOW,
    p_window_seconds: WINDOW_SECONDS,
  });
  if (allowed !== true) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  try {
    const id = await storePhoto({
      groupId,
      userId: member.userId,
      eventId: isUuid(eventId) ? eventId : null,
      caption: typeof caption === "string" ? caption.slice(0, 280) : null,
      bytes: Buffer.from(await file.arrayBuffer()),
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    const code = error instanceof Error ? error.message : "upload_failed";
    if (!STATUS[code]) console.error("media upload failed", error);
    return NextResponse.json({ error: STATUS[code] ? code : "upload_failed" }, { status: STATUS[code] ?? 500 });
  }
}
