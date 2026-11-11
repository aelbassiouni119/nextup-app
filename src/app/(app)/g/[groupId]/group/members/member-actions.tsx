"use client";

import { Ellipsis } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import type { Role } from "@/lib/types";

type Target = { id: string; name: string; role: Role };
type Action = "make_admin" | "make_member" | "transfer" | "remove";

type Props = { groupId: string; myRole: Role; target: Target };

/** What the signed-in person may do to this member. The database enforces the same rules. */
function allowedActions(myRole: Role, target: Target): Action[] {
  if (target.role === "owner") return [];
  if (myRole === "owner") {
    return [target.role === "admin" ? "make_member" : "make_admin", "transfer", "remove"];
  }
  if (myRole === "admin" && target.role === "member") return ["remove"];
  return [];
}

export function MemberActions({ groupId, myRole, target }: Props) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<Action | null>(null);
  const actions = allowedActions(myRole, target);
  if (actions.length === 0) return null;

  const copy: Record<Action, { item: string; title: string; description: string; confirm: string; destructive?: boolean }> = {
    make_admin: {
      item: "Make admin",
      title: `Make ${target.name} an admin?`,
      description: "Admins can invite people, change group settings and remove members.",
      confirm: "Make admin",
    },
    make_member: {
      item: "Remove admin role",
      title: `Remove ${target.name}'s admin role?`,
      description: "They stay in the group as a regular member.",
      confirm: "Remove admin role",
    },
    transfer: {
      item: "Transfer ownership",
      title: `Make ${target.name} the owner?`,
      description: "They take control of the group and you become an admin. Only they can undo this.",
      confirm: "Transfer ownership",
      destructive: true,
    },
    remove: {
      item: "Remove from group",
      title: `Remove ${target.name}?`,
      description: "They lose access to the group and can only return with a new invitation.",
      confirm: "Remove",
      destructive: true,
    },
  };

  async function run(action: Action) {
    const supabase = createClient();
    const call =
      action === "remove"
        ? supabase.rpc("remove_member", { p_group: groupId, p_user: target.id })
        : action === "transfer"
          ? supabase.rpc("transfer_ownership", { p_group: groupId, p_new_owner: target.id })
          : supabase.rpc("set_member_role", {
              p_group: groupId,
              p_user: target.id,
              p_role: action === "make_admin" ? "admin" : "member",
            });
    const { error } = await call;
    if (error) return messageFor(error.message);
    router.refresh();
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${target.name}`}
          className="-mr-2 flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Ellipsis className="size-5" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {actions.map((action, index) => (
            <span key={action}>
              {action === "remove" && index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                className="min-h-11 text-[15px]"
                variant={action === "remove" ? "destructive" : "default"}
                onClick={() => setConfirming(action)}
              >
                {copy[action].item}
              </DropdownMenuItem>
            </span>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirming(null)}
          title={copy[confirming].title}
          description={copy[confirming].description}
          confirmLabel={copy[confirming].confirm}
          destructive={copy[confirming].destructive}
          onConfirm={() => run(confirming)}
        />
      )}
    </>
  );
}
