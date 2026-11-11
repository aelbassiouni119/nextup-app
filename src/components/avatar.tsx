import { cn } from "@/lib/utils";

type Props = {
  name: string;
  /** Used to pick a stable colour for the initials. */
  id: string;
  url?: string | null;
  size?: number;
  className?: string;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase();
}

function hueFor(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

/** A person's picture, or their initials on a colour that stays the same for that person. */
export function Avatar({ name, id, url, size = 40, className }: Props) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived URL; the image optimizer would cache it
      <img
        src={url}
        alt=""
        width={size}
        height={size}
        style={style}
        className={cn("shrink-0 rounded-full object-cover", className)}
      />
    );
  }

  return (
    <span
      aria-hidden
      style={{ ...style, backgroundColor: `oklch(0.55 0.11 ${hueFor(id)})` }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
