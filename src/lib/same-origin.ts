const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * True when a request that changes something was sent by a page of another site.
 *
 * Browsers attach `Origin` to every such request, so a mismatch means another site is trying
 * to act with the visitor's session. Requests without `Origin` come from non-browser callers
 * (the database scheduler, scripts), which authenticate with their own secret.
 */
export function isForeignOrigin(method: string, origin: string | null, host: string | null): boolean {
  if (READS.has(method.toUpperCase()) || origin === null) return false;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}
