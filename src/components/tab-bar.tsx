"use client";

import { CalendarDays, House, Images, Lightbulb, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS: { label: string; segment: string; icon: LucideIcon }[] = [
  { label: "Home", segment: "", icon: House },
  { label: "Calendar", segment: "/calendar", icon: CalendarDays },
  { label: "Memories", segment: "/memories", icon: Images },
  { label: "Ideas", segment: "/ideas", icon: Lightbulb },
  { label: "Group", segment: "/group", icon: Users },
];

/**
 * A floating dark capsule with five icons on phones (names stay available to screen
 * readers); a left rail with labels from 900px up.
 */
export function TabBar({ groupId }: { groupId: string }) {
  const pathname = usePathname();
  const base = `/g/${groupId}`;

  return (
    <nav
      aria-label="Main"
      className={cn(
        "fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-40 px-4",
        "min-[900px]:inset-y-0 min-[900px]:right-auto min-[900px]:bottom-0 min-[900px]:w-56 min-[900px]:border-r min-[900px]:bg-background min-[900px]:px-3 min-[900px]:pt-20",
      )}
    >
      <ul
        className={cn(
          "mx-auto flex max-w-md items-center gap-1 rounded-full bg-nav p-1.5 shadow-lg shadow-black/15",
          "min-[900px]:max-w-none min-[900px]:flex-col min-[900px]:items-stretch min-[900px]:rounded-none min-[900px]:bg-transparent min-[900px]:p-0 min-[900px]:shadow-none",
        )}
      >
        {TABS.map(({ label, segment, icon: Icon }) => {
          const href = base + segment;
          const active = segment === "" ? pathname === base : pathname.startsWith(href);
          return (
            <li key={label} className="flex-1 min-[900px]:flex-none">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-12 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-3 focus-visible:ring-citrus",
                  "min-[900px]:h-11 min-[900px]:justify-start min-[900px]:gap-3 min-[900px]:rounded-xl min-[900px]:px-3 min-[900px]:text-[15px] min-[900px]:font-medium",
                  active
                    ? "bg-nav-foreground/15 text-nav-foreground min-[900px]:bg-muted min-[900px]:text-primary"
                    : "text-nav-foreground/65 hover:text-nav-foreground min-[900px]:text-muted-foreground min-[900px]:hover:text-foreground",
                )}
              >
                <Icon className="size-6 min-[900px]:size-5" strokeWidth={active ? 2.3 : 1.9} aria-hidden />
                <span className="sr-only min-[900px]:not-sr-only">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
