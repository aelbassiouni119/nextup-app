import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/server/admin";
import { isUuid } from "@/server/media/access";
import { unauthenticated } from "@/server/vault/respond";
import { getCaller } from "@/server/vault/webauthn";

/** Locks the group's hidden gallery on this device, at once. Body: `{ groupId }`. */
export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const body = await request.json().catch(() => null);
  if (!isUuid(body?.groupId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  await adminClient()
    .from("vault_unlock_sessions")
    .delete()
    .eq("user_id", caller.id)
    .eq("group_id", body.groupId)
    .eq("session_id", caller.sessionId);
  return NextResponse.json({ ok: true });
}
