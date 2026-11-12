import { NextResponse, type NextRequest } from "next/server";
import { unauthenticated, vaultError } from "@/server/vault/respond";
import { getCaller, verifyRegistration } from "@/server/vault/webauthn";

export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const body = await request.json().catch(() => null);
  if (!body?.response) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    await verifyRegistration(caller, body.response, typeof body.deviceName === "string" ? body.deviceName : "");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return vaultError(error);
  }
}
