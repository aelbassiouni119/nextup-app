"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

const REFUSALS: Record<string, string> = {
  checkin_used: "That code was just used. Scan the organizer's screen again. It has a new one.",
  checkin_expired: "That code has expired. Scan the organizer's screen again.",
  checkin_invalid: "That code isn't valid. Scan the organizer's screen again.",
  checkin_closed: "Check-in has ended. Ask the organizer to mark you.",
  not_expected: "You're not on this event's list. Ask the organizer.",
};

export function TokenCheckin({ token }: { token: string }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<{ result: string; title?: string } | null>(null);

  async function checkIn() {
    setPending(true);
    setMessage(null);
    const { data, error } = await createClient().rpc("redeem_checkin", { p_code: token });
    setPending(false);
    if (error) return setMessage(messageFor(error.message));
    if (data.result === "refused") return setMessage(REFUSALS[data.reason] ?? messageFor(data.reason));
    setDone(data);
  }

  if (done) {
    return (
      <div role="status" className="flex flex-col items-center rounded-card bg-card px-6 py-10 text-center">
        <CircleCheck className="mb-3 size-14 text-success" aria-hidden />
        <p className="text-xl font-semibold tracking-tight">
          {done.result === "excused" ? "You're excused from this one" : done.result === "already" ? "You're already checked in" : "You're checked in"}
        </p>
        {done.title && <p className="mt-1 text-[15px] text-muted-foreground">{done.title}</p>}
        <Link href="/" className={buttonVariants({ variant: "outline", size: "lg", className: "mt-6 h-12 w-full text-base" })}>
          Open Next Up
        </Link>
      </div>
    );
  }

  return (
    <section className="rounded-card bg-card p-5">
      <p className="mb-4 text-[15px] text-muted-foreground">
        This records that you&apos;re at the activity. The code only works for a few seconds, so be quick.
      </p>
      <Button size="lg" className="h-12 w-full text-base" onClick={checkIn} disabled={pending}>
        {pending ? "Checking in…" : "Check in"}
      </Button>
      {message && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {message}
        </p>
      )}
    </section>
  );
}
