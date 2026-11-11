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

/** Bottom tab bar on phones; a left rail from 900px up. */
export function TabBar({ groupId }: { groupId: string }) {
  const pathname = usePathname();
  const base = `/g/${groupId}`;

  return (
    <nav
      aria-label="Main"
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t bg-background/85 backdrop-blur-xl",
        "pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]",
        "min-[900px]:inset-y-0 min-[900px]:right-auto min-[900px]:w-56 min-[900px]:border-t-0 min-[900px]:border-r min-[900px]:px-3 min-[900px]:pt-20",
      )}
    >
      <ul className="mx-auto flex max-w-lg min-[900px]:flex-col min-[900px]:gap-1">
        {TABS.map(({ label, segment, icon: Icon }) => {
          const href = base + segment;
          const active = segment === "" ? pathname === base : pathname.startsWith(href);
          return (
            <li key={label} className="flex-1 min-[900px]:flex-none">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                  "min-[900px]:h-11 min-[900px]:flex-row min-[900px]:justify-start min-[900px]:gap-3 min-[900px]:rounded-xl min-[900px]:px-3 min-[900px]:text-[15px]",
                  active
                    ? "text-primary min-[900px]:bg-muted"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-6 min-[900px]:size-5" strokeWidth={active ? 2.4 : 2} aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
