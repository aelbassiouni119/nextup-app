"use client";

import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";

type Props = {
  ballotId: string;
  myVote: boolean | null;
  yesLabel?: string;
  noLabel?: string;
};

/** Yes / No. The current choice stays highlighted and can be changed while the vote is open. */
export function VoteButtons({ ballotId, myVote, yesLabel = "Yes", noLabel = "No" }: Props) {
  const router = useRouter();
  const [choice, setChoice] = useState(myVote);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function vote(next: boolean) {
    const previous = choice;
    setChoice(next);
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("cast_vote", { p_ballot: ballotId, p_choice: next });
    setPending(false);
    if (rpcError) {
      setChoice(previous);
      setError(messageFor(rpcError.message));
    }
    router.refresh();
  }

  const base =
    "flex h-14 flex-1 items-center justify-center gap-2 rounded-[14px] border text-[16px] font-semibold transition-all outline-none active:scale-[0.98] focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-60";

  return (
    <div>
      <div className="flex gap-3" role="group" aria-label="Your vote">
        <button
          type="button"
          disabled={pending}
          aria-pressed={choice === true}
          onClick={() => vote(true)}
          className={cn(base, choice === true ? "border-success bg-success text-background" : "border-input bg-card")}
        >
          <Check className="size-5" aria-hidden />
          {yesLabel}
        </button>
        <button
          type="button"
          disabled={pending}
          aria-pressed={choice === false}
          onClick={() => vote(false)}
          className={cn(base, choice === false ? "border-destructive bg-destructive text-background" : "border-input bg-card")}
        >
          <X className="size-5" aria-hidden />
          {noLabel}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
