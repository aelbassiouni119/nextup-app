import { NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { AVATAR_MAX_BYTES, processAvatar } from "@/server/images";

const pathFor = (userId: string) => `${userId}/avatar.webp`;

/** Replaces the signed-in user's profile picture. Body: multipart form with a `file` field. */
export async function POST(request: NextRequest) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return NextResponse.json({ error: "file_too_large" }, { status: 413 });
  }

  let avatar: Buffer;
  try {
    avatar = await processAvatar(Buffer.from(await file.arrayBuffer()));
  } catch (error) {
    const code = error instanceof Error ? error.message : "unsupported_image";
    return NextResponse.json({ error: code }, { status: code === "file_too_large" ? 413 : 415 });
  }

  const admin = adminClient();
  const path = pathFor(user.id);
  const upload = await admin.storage
    .from("avatars")
    .upload(path, avatar, { contentType: "image/webp", upsert: true, cacheControl: "0" });
  if (upload.error) {
    console.error("avatar: upload failed", upload.error);
    return NextResponse.json({ error: "upload_failed" }, { status: 500 });
  }

  await admin.from("profiles").update({ avatar_path: path }).eq("id", user.id);
  return NextResponse.json({ ok: true });
}

/** Removes the signed-in user's profile picture. */
export async function DELETE() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const admin = adminClient();
  await admin.storage.from("avatars").remove([pathFor(user.id)]);
  await admin.from("profiles").update({ avatar_path: null }).eq("id", user.id);
  return NextResponse.json({ ok: true });
}
