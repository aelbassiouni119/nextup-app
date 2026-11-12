import { NextResponse } from "next/server";
import { unauthenticated, vaultError } from "@/server/vault/respond";
import { getCaller, registrationOptions } from "@/server/vault/webauthn";

export async function POST() {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  try {
    return NextResponse.json(await registrationOptions(caller));
  } catch (error) {
    return vaultError(error);
  }
}
