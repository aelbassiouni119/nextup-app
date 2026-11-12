import { NextResponse } from "next/server";
import { isUuid } from "@/server/media/access";
import { unauthenticated, vaultError } from "@/server/vault/respond";
import { getCaller, removeCredential } from "@/server/vault/webauthn";

/**
 * Removes one of the signed-in person's own passkeys (a lost or replaced device).
 * Only works from a device that has a hidden gallery unlocked right now.
 */
export async function DELETE(_request: Request, { params }: RouteContext<"/api/v1/vault/credentials/[credentialId]">) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const { credentialId } = await params;
  if (!isUuid(credentialId)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    await removeCredential(caller, credentialId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return vaultError(error);
  }
}
