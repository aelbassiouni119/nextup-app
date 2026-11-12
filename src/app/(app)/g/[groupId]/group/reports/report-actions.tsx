"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

/** Delete the reported photo, or keep it and close the request. */
export function ReportActions({ reportId, assetId }: { reportId: string; assetId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(remove: boolean) {
    setBusy(true);
    setError(null);
    if (remove) {
      const response = await fetch(`/api/v1/media/${assetId}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setError(messageFor(payload.error));
        setBusy(false);
        return;
      }
      // Deleting the photo removes its requests with it.
    } else {
      const { error: rpcError } = await createClient().rpc("resolve_media_report", { p_report: reportId });
      if (rpcError) {
        setError(messageFor(rpcError.message));
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="mt-3">
      <div className="flex gap-2">
        <Button variant="destructive" className="h-11 flex-1" disabled={busy} onClick={() => act(true)}>
          Delete photo
        </Button>
        <Button variant="outline" className="h-11 flex-1" disabled={busy} onClick={() => act(false)}>
          Keep it
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
