"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { controlClass } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

/** "I can't make it": opens a reason field, then asks the group. */
export function AbsenceForm({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim()) {
      setError("Say why, so the group can decide.");
      return;
    }
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("request_absence", { p_event: eventId, p_reason: reason });
    setPending(false);
    if (rpcError) {
      setError(messageFor(rpcError.message));
      return;
    }
    router.refresh();
  }

  if (!open) {
    return (
      <Button variant="outline" size="lg" className="h-12 w-full text-base" onClick={() => setOpen(true)}>
        I can&apos;t make it
      </Button>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="space-y-2">
        <Label htmlFor="absence-reason">Reason</Label>
        <textarea
          id="absence-reason"
          className={`${controlClass} h-24 resize-none py-3`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={280}
          autoFocus
          aria-describedby="absence-hint"
        />
        <p id="absence-hint" className="text-sm text-muted-foreground">
          The whole group sees this.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Asking…" : "Ask the group"}
      </Button>
    </form>
  );
}
