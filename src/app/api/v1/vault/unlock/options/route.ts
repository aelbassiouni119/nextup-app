import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/server/media/access";
import { unauthenticated, vaultError } from "@/server/vault/respond";
import { getCaller, unlockOptions } from "@/server/vault/webauthn";

export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const body = await request.json().catch(() => null);
  if (!isUuid(body?.groupId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    return NextResponse.json(await unlockOptions(caller, body.groupId));
  } catch (error) {
    return vaultError(error);
  }
}
