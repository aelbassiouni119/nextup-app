"use client";

import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

const IDLE_MS = 2 * 60 * 1000;

/**
 * Wraps the unlocked gallery and keeps it honest on this device.
 *
 * It locks when the person taps Lock, after two minutes without touching anything, when the
 * app goes to the background, and when they leave this screen. Locking blanks the content
 * here first and only then tells the server, so it also works with no connection.
 *
 * It also re-checks with the server whenever the screen comes back (for example via the
 * browser's Back button, which can restore an old copy of the page): if the server says
 * "locked", the content is removed.
 */
export function VaultSession({ groupId, children }: { groupId: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(false);

  const tellServer = useCallback(() => {
    // `keepalive` lets the request finish even if the page is being hidden or closed.
    return fetch("/api/v1/vault/lock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ groupId }),
      keepalive: true,
    }).catch(() => undefined);
  }, [groupId]);

  const lock = useCallback(() => {
    setOpen(false);
    void tellServer().finally(() => router.refresh());
  }, [router, tellServer]);

  const verify = useCallback(async () => {
    try {
      const response = await fetch(`/api/v1/vault/status?group=${groupId}`, { cache: "no-store" });
      const status = response.ok ? await response.json() : null;
      if (!status?.unlockedUntil) {
        setOpen(false);
        router.refresh();
      }
    } catch {
      // Cannot ask the server: do not keep hidden photos on screen on trust.
      setOpen(false);
    }
  }, [groupId, router]);

  useEffect(() => {
    mounted.current = true;
    const restart = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(lock, IDLE_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") lock();
      else void verify();
    };
    const onPageShow = () => void verify();

    restart();
    // This copy of the page may have been restored from history after the session ended.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the check is asynchronous; state changes after it resolves
    void verify();
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    for (const event of events) window.addEventListener(event, restart, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", lock);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      for (const event of events) window.removeEventListener(event, restart);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", lock);
      window.removeEventListener("pageshow", onPageShow);
      // Leaving the screen ends the session. The short delay tells a real leave apart from
      // React re-running this effect while the screen stays mounted.
      setTimeout(() => {
        if (!mounted.current) void tellServer();
      }, 0);
    };
  }, [lock, verify, tellServer]);

  if (!open) {
    return (
      <p role="status" className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
        Locked.
      </p>
    );
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3 rounded-card bg-card px-5 py-3">
        <p className="text-sm text-muted-foreground">Unlocked. Locks by itself after 2 minutes, or when you leave.</p>
        <Button variant="outline" className="h-11 shrink-0" onClick={lock}>
          <Lock aria-hidden />
          Lock
        </Button>
      </div>
      {children}
    </>
  );
}
