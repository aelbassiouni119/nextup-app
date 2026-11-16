/** The Next Up mark: two chevrons on a pine tile (the same mark as the app icon). */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="Next Up" className="shrink-0">
      <rect width="100" height="100" rx="28" className="fill-primary" />
      <g fill="none" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" transform="translate(19 19) scale(0.62)">
        <path d="M26 28 L48 50 L26 72" className="stroke-primary-foreground" />
        <path d="M54 28 L76 50 L54 72" className="stroke-citrus" />
      </g>
    </svg>
  );
}
