"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { zonedTimeToUtc } from "@/lib/format";
import { createClient } from "@/lib/supabase/browser";

/** A section that stays folded until the organizer needs it. */
function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group rounded-[14px] border">
      <summary className="flex h-12 cursor-pointer list-none items-center justify-between px-4 text-[16px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
        {label}
        <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="border-t p-4">{children}</div>
    </details>
  );
}

type Details = { location: string; mapUrl: string; eventUrl: string; cost: string; notes: string };

/** Small corrections the organizer can make without a vote. */
export function EditDetailsForm({ eventId, initial }: { eventId: string; initial: Details }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = (key: keyof Details, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("update_event_details", {
      p_event: eventId,
      p_fields: {
        location: values.location,
        map_url: values.mapUrl.trim(),
        event_url: values.eventUrl.trim(),
        cost_per_person: values.cost === "" ? null : Number(values.cost),
        notes: values.notes,
      },
    });
    setPending(false);
    if (rpcError) {
      setError(messageFor(rpcError.message));
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <Fold label="Edit details">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field id="edit-location" label="Where">
          <input id="edit-location" className={controlClass} value={values.location} onChange={(e) => set("location", e.target.value)} maxLength={200} />
        </Field>
        <Field id="edit-map" label="Map link">
          <input id="edit-map" type="url" className={controlClass} value={values.mapUrl} onChange={(e) => set("mapUrl", e.target.value)} placeholder="https://" />
        </Field>
        <Field id="edit-link" label="Booking or event link">
          <input id="edit-link" type="url" className={controlClass} value={values.eventUrl} onChange={(e) => set("eventUrl", e.target.value)} placeholder="https://" />
        </Field>
        <Field id="edit-cost" label="Cost per person">
          <input id="edit-cost" type="number" inputMode="decimal" min={0} step="0.5" className={controlClass} value={values.cost} onChange={(e) => set("cost", e.target.value)} />
        </Field>
        <Field id="edit-notes" label="Practical notes">
          <textarea id="edit-notes" className={`${controlClass} h-24 resize-none py-3`} value={values.notes} onChange={(e) => set("notes", e.target.value)} maxLength={1000} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="text-sm text-success">
            Saved.
          </p>
        )}
        <Button type="submit" variant="outline" size="lg" className="h-12 w-full text-base" disabled={pending}>
          {pending ? "Saving…" : "Save details"}
        </Button>
      </form>
    </Fold>
  );
}

type When = { date: string; startTime: string; endTime: string };

/** Moving the event is a group decision: this starts the vote. */
export function ChangeDateForm({ eventId, timezone, initial }: { eventId: string; timezone: string; initial: When }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: keyof When, value: string) => setValues((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.date || !values.startTime) {
      setError("Pick a date and a start time.");
      return;
    }
    if (values.endTime && values.endTime <= values.startTime) {
      setError("The end must be after the start.");
      return;
    }
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("request_event_change", {
      p_event: eventId,
      p_starts_at: zonedTimeToUtc(values.date, values.startTime, timezone).toISOString(),
      p_ends_at: values.endTime ? zonedTimeToUtc(values.date, values.endTime, timezone).toISOString() : null,
    });
    setPending(false);
    if (rpcError) {
      setError(
        rpcError.message === "invalid_input" ? "Pick a date and time in the future." : messageFor(rpcError.message),
      );
      return;
    }
    router.refresh();
  }

  return (
    <Fold label="Change date">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-sm text-muted-foreground">
          The group votes on the new date. Approved absences stay valid.
        </p>
        <Field id="change-date" label="New date">
          <input id="change-date" type="date" className={controlClass} value={values.date} onChange={(e) => set("date", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field id="change-start" label="Starts">
            <input id="change-start" type="time" className={controlClass} value={values.startTime} onChange={(e) => set("startTime", e.target.value)} />
          </Field>
          <Field id="change-end" label="Ends (optional)">
            <input id="change-end" type="time" className={controlClass} value={values.endTime} onChange={(e) => set("endTime", e.target.value)} />
          </Field>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" variant="outline" size="lg" className="h-12 w-full text-base" disabled={pending}>
          {pending ? "Starting…" : "Start the vote"}
        </Button>
      </form>
    </Fold>
  );
}
