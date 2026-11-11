"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

export function JoinButton({ token, groupName }: { token: string; groupName: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setPending(true);
    setError(null);
    const { data, error: rpcError } = await createClient().rpc("accept_invitation", { p_token: token });
    if (rpcError) {
      setError(messageFor(rpcError.message));
      setPending(false);
      return;
    }
    router.replace(`/g/${data}`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button size="lg" className="h-12 w-full text-base" onClick={join} disabled={pending}>
        {pending ? "Joining…" : `Join ${groupName}`}
      </Button>
    </div>
  );
}
