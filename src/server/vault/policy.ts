/** Rules for the hidden gallery that do not need the database, kept separate so they are easy to test. */

export type RelyingParty = { id: string; origin: string; name: "Next Up" };

/** The site passkeys are bound to. A passkey made for one address does not work on another. */
export function relyingParty(appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ""): RelyingParty {
  const url = new URL(appUrl);
  return { id: url.hostname, origin: url.origin, name: "Next Up" };
}

const FRESH_SIGN_IN_MS = 10 * 60 * 1000;
export const ENROLMENT_WAIT_HOURS = 24;

export type EnrolmentDecision = "allowed" | "needs_fresh_sign_in" | "needs_request" | "waiting";

/**
 * May this person add a passkey on the device they are using right now?
 *
 * The very first passkey of an account only needs a sign-in on this device in the last ten
 * minutes. After that, every further device (also when all earlier passkeys were removed)
 * needs a request that was approved from a device that can already unlock, or has waited
 * 24 hours.
 *
 * What this does and does not protect against: someone who gets into the email account of a
 * member who already set up a device has to wait 24 hours, during which the member is told.
 * For a member who never set up any device, the email account alone is enough.
 */
export function enrolmentDecision(input: {
  credentialCount: number;
  /** True once the account has had a passkey, even if none is left. */
  everEnrolled?: boolean;
  /** When this device's sign-in session began. */
  signedInAt: Date | null;
  enrolment: { status: string; availableAt: Date } | null;
  /** The database's time, which request waiting periods are measured in. */
  now: Date;
  /** The real time, which the sign-in is measured in. Defaults to `now`. */
  realNow?: Date;
}): EnrolmentDecision {
  const clock = input.realNow ?? input.now;
  const fresh = !!input.signedInAt && clock.getTime() - input.signedInAt.getTime() <= FRESH_SIGN_IN_MS;

  if (input.credentialCount > 0 || input.everEnrolled) {
    const request = input.enrolment;
    const open = request && (request.status === "pending" || request.status === "approved") ? request : null;
    if (!open) return "needs_request";
    if (open.status === "pending" && open.availableAt > input.now) return "waiting";
  }

  return fresh ? "allowed" : "needs_fresh_sign_in";
}
