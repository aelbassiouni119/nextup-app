"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";

export type Passkey = { id: string; deviceName: string; added: string; lastUsed: string | null };
export type PendingDevice = { id: string; status: string; availableLabel: string };

/** The devices that can open this account's hidden galleries, and requests to add another. */
export function Passkeys({ passkeys, pending }: { passkeys: Passkey[]; pending: PendingDevice | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(path: string, init: RequestInit) {
    setBusy(true);
    setError(null);
    const response = await fetch(path, init);
    setBusy(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      setError(
        payload.error === "vault_locked"
          ? "Unlock a hidden gallery on this device first, then try again."
          : messageFor(payload.error),
      );
      return;
    }
    router.refresh();
  }

  const enrol = (body: object) =>
    call("/api/v1/vault/enrol", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  return (
    <section className="mt-10" aria-labelledby="passkeys-heading">
      <h2 id="passkeys-heading" className="mb-1 px-1 text-lg font-semibold tracking-tight">
        Hidden gallery devices
      </h2>
      <p className="mb-3 px-1 text-[15px] text-muted-foreground">
        Devices that can open hidden galleries with Face ID, Touch ID or their passcode.
      </p>

      {pending && (
        <div className="mb-3 rounded-card bg-card p-5">
          <p className="text-[16px] font-medium">A new device asked to be added</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {pending.status === "approved" ? "Approved. It can be set up now." : `Not you? Cancel it. Otherwise it becomes usable ${pending.availableLabel}.`}
          </p>
          <div className="mt-3 flex gap-2">
            {pending.status === "pending" && passkeys.length > 0 && (
              <Button className="h-11 flex-1" disabled={busy} onClick={() => enrol({ approve: pending.id })}>
                Approve
              </Button>
            )}
            <Button variant="outline" className="h-11 flex-1" disabled={busy} onClick={() => enrol({ cancel: pending.id })}>
              Cancel request
            </Button>
          </div>
        </div>
      )}

      {passkeys.length === 0 ? (
        <p className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
          None yet. Open a group&apos;s hidden gallery to set this device up.
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-card bg-card">
          {passkeys.map((passkey) => (
            <li key={passkey.id} className="flex min-h-16 items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[16px] font-medium">{passkey.deviceName}</p>
                <p className="text-sm text-muted-foreground">
                  Added {passkey.added}
                  {passkey.lastUsed ? ` · last used ${passkey.lastUsed}` : ""}
                </p>
              </div>
              <Button
                variant="destructive"
                className="h-11"
                disabled={busy}
                onClick={() => call(`/api/v1/vault/credentials/${passkey.id}`, { method: "DELETE" })}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-2 px-1 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
