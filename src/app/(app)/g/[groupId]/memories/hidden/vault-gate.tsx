"use client";

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { forgetThisDevice } from "@/lib/push-client";
import { createClient } from "@/lib/supabase/browser";

type Status = {
  enrolled: boolean;
  decision: "allowed" | "needs_fresh_sign_in" | "needs_request" | "waiting";
  enrolment: { id: string; status: string; availableAt: string } | null;
};

async function post(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error ?? "server_error");
  return payload;
}

/** The person closed the device's prompt or it timed out: not an error worth a red message. */
const wasCancelled = (error: unknown) => error instanceof Error && (error.name === "NotAllowedError" || error.name === "AbortError");

/**
 * The locked hidden gallery: a padlock and one button. Shows nothing about what is inside.
 * Unlocking asks the device to verify its owner (Face ID, Touch ID or the passcode) and the
 * server to check the answer.
 */
export function VaultGate({ groupId }: { groupId: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whether this device has a passkey for the account is only known by trying; remember a refusal.
  const [notOnThisDevice, setNotOnThisDevice] = useState(false);

  async function load() {
    const response = await fetch(`/api/v1/vault/status?group=${groupId}`);
    if (response.ok) setStatus(await response.json());
  }

  useEffect(() => {
    // Data fetching on mount; the state update happens after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      if (!wasCancelled(caught)) setError(messageFor(caught instanceof Error ? caught.message : undefined));
    } finally {
      setPending(false);
    }
  }

  const unlock = () =>
    run(async () => {
      const optionsJSON = await post("/api/v1/vault/unlock/options", { groupId });
      let response;
      try {
        response = await startAuthentication({ optionsJSON });
      } catch (caught) {
        // No passkey for this account on this device: offer to add this device instead.
        if (!wasCancelled(caught)) setNotOnThisDevice(true);
        throw caught;
      }
      await post("/api/v1/vault/unlock/verify", { response });
      router.refresh();
    });

  const setUp = () =>
    run(async () => {
      const optionsJSON = await post("/api/v1/vault/register/options");
      const response = await startRegistration({ optionsJSON });
      const deviceName = /iPhone|iPad/.test(navigator.userAgent) ? "iPhone or iPad" : /Android/.test(navigator.userAgent) ? "Android phone" : "Computer";
      await post("/api/v1/vault/register/verify", { response, deviceName });
      setNotOnThisDevice(false);
      await load();
    });

  const requestThisDevice = () =>
    run(async () => {
      await post("/api/v1/vault/enrol");
      await load();
    });

  const signOut = async () => {
    await forgetThisDevice();
    await createClient().auth.signOut();
    router.replace(`/sign-in?next=${encodeURIComponent(`/g/${groupId}/memories/hidden`)}`);
  };

  const wantsSetup = status && (!status.enrolled || notOnThisDevice);

  return (
    <section className="flex flex-col items-center rounded-card bg-card px-6 py-12 text-center">
      <span className="mb-5 flex size-20 items-center justify-center rounded-full bg-muted">
        <LockKeyhole className="size-9" aria-hidden />
      </span>

      {!status ? (
        <p className="text-muted-foreground" role="status">
          Checking this device…
        </p>
      ) : !wantsSetup ? (
        <>
          <h2 className="text-xl font-semibold tracking-tight">Locked</h2>
          <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">
            Uses this device&apos;s Face ID, Touch ID or passcode.
          </p>
          <Button size="lg" className="mt-6 h-12 w-full max-w-xs text-base" onClick={unlock} disabled={pending}>
            {pending ? "Waiting for your device…" : "Unlock"}
          </Button>
        </>
      ) : status.decision === "allowed" ? (
        <>
          <h2 className="text-xl font-semibold tracking-tight">Set up this device</h2>
          <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">
            The hidden gallery opens with a passkey stored on your device. Setting it up takes one Face ID,
            Touch ID or passcode check.
          </p>
          <Button size="lg" className="mt-6 h-12 w-full max-w-xs text-base" onClick={setUp} disabled={pending}>
            {pending ? "Waiting for your device…" : "Set up on this device"}
          </Button>
        </>
      ) : status.decision === "needs_fresh_sign_in" ? (
        <>
          <h2 className="text-xl font-semibold tracking-tight">Sign in again first</h2>
          <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">
            For safety, a device can only be set up within 10 minutes of signing in.
          </p>
          <Button size="lg" className="mt-6 h-12 w-full max-w-xs text-base" onClick={signOut}>
            Sign out and back in
          </Button>
        </>
      ) : status.decision === "needs_request" ? (
        <>
          <h2 className="text-xl font-semibold tracking-tight">Add this device</h2>
          <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">
            Another device already opens your hidden galleries. Ask to add this one. Then approve it
            on that device under Profile, or wait 24 hours.
          </p>
          <Button size="lg" className="mt-6 h-12 w-full max-w-xs text-base" onClick={requestThisDevice} disabled={pending}>
            Ask to add this device
          </Button>
        </>
      ) : (
        <>
          <h2 className="text-xl font-semibold tracking-tight">Waiting for approval</h2>
          <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">
            Approve this device from your profile on a device that already opens hidden galleries. Otherwise it
            becomes available on{" "}
            {status.enrolment
              ? new Date(status.enrolment.availableAt).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })
              : "tomorrow"}
            .
          </p>
          <Button variant="outline" size="lg" className="mt-6 h-12 w-full max-w-xs text-base" onClick={() => void load()}>
            Check again
          </Button>
        </>
      )}

      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
