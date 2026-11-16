"use client";

import { Heart } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";
import { IdeaForm, type IdeaValues } from "./idea-form";

type Props = {
  groupId: string;
  currency: string;
  idea: IdeaValues & { id: string };
  likes: number;
  liked: boolean;
  canEdit: boolean;
  /** The round this idea can be used for right now, when the viewer is its organizer. */
  usableRound: string | null;
};

/** Favorite, use for this week, edit and delete for one idea. */
export function IdeaActions({ groupId, currency, idea, likes, liked, canEdit, usableRound }: Props) {
  const router = useRouter();
  const [isLiked, setIsLiked] = useState(liked);
  const [count, setCount] = useState(likes);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    // Show the change at once; put it back if the server refuses.
    setIsLiked(!isLiked);
    setCount(count + (isLiked ? -1 : 1));
    const { data, error: rpcError } = await createClient().rpc("toggle_idea_favorite", { p_idea: idea.id });
    if (rpcError) {
      setIsLiked(isLiked);
      setCount(count);
      setError(messageFor(rpcError.message));
    } else if (data !== !isLiked) {
      router.refresh();
    }
  }

  async function use() {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("use_idea", { p_idea: idea.id, p_round: usableRound });
    if (rpcError) {
      setBusy(false);
      return setError(messageFor(rpcError.message));
    }
    // Tells the form to drop anything typed there earlier: the idea replaces it.
    router.push(`/g/${groupId}/propose?from=idea`);
  }

  async function remove() {
    const { error: rpcError } = await createClient().rpc("delete_idea", { p_idea: idea.id });
    if (rpcError) return messageFor(rpcError.message);
    router.refresh();
  }

  if (editing) {
    return (
      <div className="mt-4">
        <IdeaForm groupId={groupId} currency={currency} idea={idea} onDone={() => setEditing(false)} />
      </div>
    );
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          aria-pressed={isLiked}
          aria-label={isLiked ? `Remove ${idea.title} from your favorites` : `Add ${idea.title} to your favorites`}
          className={cn(
            "flex h-11 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium outline-none transition-transform active:scale-95 focus-visible:ring-3 focus-visible:ring-ring/40",
            isLiked ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
          )}
        >
          <Heart className="size-5" fill={isLiked ? "currentColor" : "none"} aria-hidden />
          {count}
        </button>
        {usableRound && (
          <Button className="h-11" onClick={use} disabled={busy}>
            {busy ? "Opening…" : "Use for this week"}
          </Button>
        )}
        {canEdit && (
          <>
            <Button variant="ghost" className="h-11" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button variant="ghost" className="h-11 text-destructive" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${idea.title}"?`}
        description="It disappears from the group's ideas for everyone."
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      />
    </div>
  );
}
