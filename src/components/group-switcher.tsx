"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type Props = { current: { id: string; name: string }; groups: { id: string; name: string }[] };

/** Shows the current group's name; opens a menu to jump to another group or create one. */
export function GroupSwitcher({ current, groups }: Props) {
  const router = useRouter();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Current group: ${current.name}. Switch group`}
        className="-ml-2 flex h-11 max-w-[70vw] items-center gap-1.5 rounded-xl px-2 text-[17px] font-semibold tracking-tight outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="truncate">{current.name}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-60">
        {groups.map((group) => (
          <DropdownMenuItem
            key={group.id}
            className="min-h-11 text-[15px]"
            onClick={() => router.push(`/g/${group.id}`)}
          >
            <span className="flex-1 truncate">{group.name}</span>
            {group.id === current.id && <Check className="size-4 text-primary" aria-label="Current" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11 text-[15px]" onClick={() => router.push("/groups/new")}>
          <Plus className="size-4" aria-hidden />
          New group
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
