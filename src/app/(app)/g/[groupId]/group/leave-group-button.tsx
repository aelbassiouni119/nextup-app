"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

type Props = { groupId: string; groupName: string; isOwner: boolean; isOnlyMember: boolean };

export function LeaveGroupButton({ groupId, groupName, isOwner, isOnlyMember }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const blocked = isOwner && !isOnlyMember;

  async function leave() {
    const { error } = await createClient().rpc("leave_group", { p_group: groupId });
    if (error) return messageFor(error.message);
    router.replace("/");
    router.refresh();
  }

  return (
    <>
      <Button
        variant="destructive"
        size="lg"
        className="h-12 w-full text-base"
        onClick={() => setOpen(true)}
        disabled={blocked}
      >
        {isOnlyMember ? "Delete group" : "Leave group"}
      </Button>
      {blocked && (
        <p className="mt-2 text-center text-sm text-muted-foreground">
          You&apos;re the owner. Transfer ownership to someone else before leaving.
        </p>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={isOnlyMember ? `Delete ${groupName}?` : `Leave ${groupName}?`}
        description={
          isOnlyMember
            ? "You're the only member, so leaving deletes the group and everything in it. This can't be undone."
            : "You'll lose access to this group. You can only come back with a new invitation."
        }
        confirmLabel={isOnlyMember ? "Delete group" : "Leave group"}
        destructive
        onConfirm={leave}
      />
    </>
  );
}
