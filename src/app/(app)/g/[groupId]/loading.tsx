/** Shown while a group screen is loading: grey shapes where the content will be. */
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="space-y-4 motion-safe:animate-pulse">
      <div className="h-8 w-2/5 rounded-lg bg-muted" />
      <div className="h-36 rounded-card bg-muted" />
      <div className="h-20 rounded-card bg-muted" />
      <div className="h-20 rounded-card bg-muted" />
    </div>
  );
}
