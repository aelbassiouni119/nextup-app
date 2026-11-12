import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/server/admin";
import { isUuid } from "@/server/media/access";
import { unauthenticated } from "@/server/vault/respond";
import { enrolmentState, getCaller } from "@/server/vault/webauthn";

/** What this device can do with the group's hidden gallery right now. */
export async function GET(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const groupId = request.nextUrl.searchParams.get("group");

  const state = await enrolmentState(caller);
  let unlockedUntil: string | null = null;
  if (isUuid(groupId)) {
    const admin = adminClient();
    const { data: now } = await admin.rpc("app_now");
    const { data } = await admin
      .from("vault_unlock_sessions")
      .select("expires_at")
      .eq("user_id", caller.id)
      .eq("group_id", groupId)
      .eq("session_id", caller.sessionId)
      .gt("expires_at", now)
      .maybeSingle();
    unlockedUntil = data?.expires_at ?? null;
  }

  return NextResponse.json({
    enrolled: state.credentialCount > 0,
    decision: state.decision,
    enrolment: state.enrolment ? { id: state.enrolment.id, status: state.enrolment.status, availableAt: state.enrolment.availableAt } : null,
    unlockedUntil,
  });
}
