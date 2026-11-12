import "server-only";
import { NextResponse } from "next/server";

const STATUS: Record<string, number> = {
  forbidden: 403,
  not_enrolled: 409,
  needs_fresh_sign_in: 409,
  needs_request: 409,
  waiting: 409,
  vault_locked: 423,
  request_closed: 409,
  challenge_expired: 400,
  passkey_rejected: 400,
  not_found: 404,
};

/** Turns an error thrown by the vault functions into a response with its error code. */
export function vaultError(error: unknown): NextResponse {
  const code = error instanceof Error ? error.message : "";
  if (!STATUS[code]) console.error("vault error", error);
  return NextResponse.json({ error: STATUS[code] ? code : "server_error" }, { status: STATUS[code] ?? 500 });
}

export const unauthenticated = () => NextResponse.json({ error: "unauthenticated" }, { status: 401 });
