import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/server/media/access";
import { unauthenticated, vaultError } from "@/server/vault/respond";
import { approveEnrolment, cancelEnrolment, getCaller, requestEnrolment } from "@/server/vault/webauthn";

/**
 * Adding a passkey on a further device.
 *   POST {}               ask for it on this device
 *   POST { approve: id }  approve it from a device that has just unlocked a hidden gallery
 *   POST { cancel: id }   withdraw it
 */
export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return unauthenticated();
  const body = (await request.json().catch(() => ({}))) ?? {};
  try {
    if ("approve" in body || "cancel" in body) {
      // A malformed id must not fall through and create a request.
      if (isUuid(body.approve)) await approveEnrolment(caller, body.approve);
      else if (isUuid(body.cancel)) await cancelEnrolment(caller, body.cancel);
      else return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    } else {
      await requestEnrolment(caller);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return vaultError(error);
  }
}
