import { timingSafeEqual } from "node:crypto";

/**
 * Whether the secret sent with a job request is the configured one. Compared in constant
 * time; an unset secret never matches anything.
 */
export function checkJobSecret(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
