"use client";

import jsQR from "jsqr";
import { Camera, CircleCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { controlClass } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

type Outcome = { result: "checked_in" | "already" | "excused" | "refused"; reason?: string; title?: string };

const REFUSALS: Record<string, string> = {
  checkin_used: "That code was just used. Look at the organizer's screen again. It has a new one.",
  checkin_expired: "That code has expired. Use the one on the organizer's screen now.",
  checkin_invalid: "That's not the code on the organizer's screen.",
  checkin_closed: "Check-in has ended. Ask the organizer to mark you.",
  not_expected: "You're not on this event's list. Ask the organizer.",
};

/** Sends a code to the server as the signed-in member and reports what happened. */
async function redeem(code: string): Promise<{ outcome?: Outcome; error?: string }> {
  const { data, error } = await createClient().rpc("redeem_checkin", { p_code: code });
  if (error) return { error: messageFor(error.message) };
  return { outcome: data as Outcome };
}

/**
 * A member's side of check-in: scan the organizer's QR code with the camera, or type the
 * six digits shown under it.
 */
export function CheckinPanel({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [digits, setDigits] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<Outcome | null>(null);
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  const handle = useCallback(
    async (code: string) => {
      setPending(true);
      setMessage(null);
      const { outcome, error } = await redeem(code);
      setPending(false);
      if (error) return setMessage(error);
      if (outcome!.result === "refused") return setMessage(REFUSALS[outcome!.reason ?? ""] ?? messageFor(outcome!.reason));
      setDone(outcome!);
      router.refresh();
    },
    [router],
  );

  // Camera scanning: read frames until one contains a check-in link, then stop the camera.
  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | undefined;
    let frame = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");

    const stop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };

    function tick() {
      const element = video.current;
      if (stopped || !element) return;
      if (element.readyState >= 2 && element.videoWidth > 0) {
        canvas.width = element.videoWidth;
        canvas.height = element.videoHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(element, 0, 0);
        const found = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        const token = found?.data.match(/\/checkin\/([A-Za-z0-9_-]{20,})$/)?.[1];
        if (token) {
          stop();
          setScanning(false);
          void handle(token);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    }

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((granted) => {
        if (stopped) return granted.getTracks().forEach((track) => track.stop());
        stream = granted;
        if (video.current) {
          video.current.srcObject = granted;
          void video.current.play();
        }
        frame = requestAnimationFrame(tick);
      })
      .catch(() => {
        setScanning(false);
        setMessage("Couldn't use the camera. Type the six digits instead.");
      });

    if (!navigator.mediaDevices) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to a missing browser feature
      setScanning(false);
      setMessage("This browser can't use the camera here. Type the six digits instead.");
    }
    return stop;
  }, [scanning, handle]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (digits.length === 6) void handle(`${eventId}:${digits}`);
  }

  if (done) {
    return (
      <div role="status" className="flex flex-col items-center rounded-2xl bg-success/10 px-5 py-8 text-center">
        <CircleCheck className="mb-3 size-14 text-success motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden />
        <p className="text-xl font-semibold tracking-tight">
          {done.result === "excused" ? "You're excused from this one" : done.result === "already" ? "You're already checked in" : "You're checked in"}
        </p>
        {done.result !== "excused" && <p className="mt-1 text-[15px] text-muted-foreground">The organizer&apos;s screen shows you as here.</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {scanning ? (
        <div className="space-y-3">
          <video ref={video} playsInline muted className="aspect-square w-full rounded-2xl bg-black object-cover" aria-label="Camera view" />
          <Button variant="outline" size="lg" className="h-12 w-full text-base" onClick={() => setScanning(false)}>
            Stop scanning
          </Button>
        </div>
      ) : (
        <Button size="lg" className="h-12 w-full text-base" onClick={() => { setMessage(null); setScanning(true); }} disabled={pending}>
          <Camera aria-hidden />
          Scan code
        </Button>
      )}

      <form onSubmit={submit} className="space-y-2" noValidate>
        <label htmlFor="checkin-digits" className="block text-sm font-medium">
          Or type the six digits
        </label>
        <div className="flex gap-2">
          <input
            id="checkin-digits"
            inputMode="numeric"
            autoComplete="off"
            pattern="[0-9]{6}"
            maxLength={6}
            value={digits}
            onChange={(e) => setDigits(e.target.value.replace(/\D/g, ""))}
            className={`${controlClass} text-center text-xl tracking-[0.3em]`}
          />
          <Button type="submit" variant="outline" size="lg" className="h-12 shrink-0 text-base" disabled={pending || digits.length !== 6}>
            {pending ? "Checking…" : "Check in"}
          </Button>
        </div>
      </form>

      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}
