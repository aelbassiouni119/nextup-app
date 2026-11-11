/**
 * Returns `next` only when it is a path on this site; otherwise "/".
 * Guards post-sign-in redirects against open-redirect tricks such as `//evil.example`.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next) return "/";
  const isLocalPath = /^\/(?![/\\])[^\s\\]*$/.test(next);
  return isLocalPath ? next : "/";
}
