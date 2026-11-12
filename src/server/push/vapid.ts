import "server-only";
import { sendNotification } from "web-push";
import type { PushSender } from "./deliver";

/** The Web Push sender, or null when this deployment has no VAPID keys configured. */
export function vapidSender(): PushSender | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;

  return (target, payload, options) =>
    // A push service that does not answer within five seconds must not hold up everyone else.
    sendNotification(target, payload, { ...options, timeout: 5000, vapidDetails: { subject, publicKey, privateKey } });
}
