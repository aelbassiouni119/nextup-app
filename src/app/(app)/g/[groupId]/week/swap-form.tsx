"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { controlClass } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

type Props = {
  roundId: string;
  members: { id: string; name: string }[];
  /** Admin mode: sets the organizer directly instead of asking the other member. */
  adminOverride?: boolean;
};

/** Pick a member to hand the week to. */
export function SwapForm({ roundId, members, adminOverride = false }: Props) {
  const router = useRouter();
  const [target, setTarget] = useState(members[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldId = adminOverride ? "override-member" : "swap-member";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const supabase = createClient();
    const { error: rpcError } = adminOverride
      ? await supabase.rpc("admin_set_organizer", { p_round: roundId, p_user: target })
      : await supabase.rpc("request_swap", { p_round: roundId, p_to: target });
    setPending(false);
    if (rpcError) setError(messageFor(rpcError.message));
    router.refresh();
  }

  if (members.length === 0) return null;

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor={fieldId}>{adminOverride ? "New organizer" : "Swap with"}</Label>
        <select id={fieldId} className={controlClass} value={target} onChange={(e) => setTarget(e.target.value)}>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" variant="outline" size="lg" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Working…" : adminOverride ? "Set as organizer" : "Ask to swap"}
      </Button>
    </form>
  );
}
