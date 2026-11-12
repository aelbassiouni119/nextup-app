import { NextResponse } from "next/server";
import { adminClient } from "@/server/admin";
import { isUuid } from "@/server/media/access";
import { unauthenticated } from "@/server/vault/respond";
import { getCaller } from "@/server/vault/webauthn";

/** Removes one of the signed-in person's own passkeys (for a lost or replaced device). */
export async function DELETE(_request: Request, { params }: RouteContext<"/api/v1/vault/credentials/[credentialId]">) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const { credentialId } = await params;
  if (!isUuid(credentialId)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { data } = await adminClient().from("vault_credentials").delete().eq("id", credentialId).eq("user_id", caller.id).select("id");
  if (!data?.length) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
