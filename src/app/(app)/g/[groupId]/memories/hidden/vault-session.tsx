"use client";

import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

const IDLE_MS = 2 * 60 * 1000;

/**
 * Keeps the unlocked gallery honest on this device: it locks when the person taps Lock,
 * after two minutes without touching anything, and as soon as the app goes to the background.
 * The server ends the session too (after five minutes without use), so this is the polite
 * half of the lock, not the only one.
 */
export function VaultSession({ groupId }: { groupId: string }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const lock = useCallback(() => {
    // `keepalive` lets the request finish even if the page is being hidden or closed.
    void fetch("/api/v1/vault/lock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ groupId }),
      keepalive: true,
    }).finally(() => router.refresh());
  }, [groupId, router]);

  useEffect(() => {
    const restart = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(lock, IDLE_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") lock();
    };

    restart();
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    for (const event of events) window.addEventListener(event, restart, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", lock);
    return () => {
      clearTimeout(timer.current);
      for (const event of events) window.removeEventListener(event, restart);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", lock);
    };
  }, [lock]);

  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-card bg-card px-5 py-3">
      <p className="text-sm text-muted-foreground">Unlocked. Locks by itself after 2 minutes, or when you leave the app.</p>
      <Button variant="outline" className="h-11 shrink-0" onClick={lock}>
        <Lock aria-hidden />
        Lock
      </Button>
    </div>
  );
}
