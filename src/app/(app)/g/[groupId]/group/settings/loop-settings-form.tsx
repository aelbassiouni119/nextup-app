"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

type Values = {
  weekStartDow: number;
  weekStartTime: string;
  proposalDeadlineHours: number;
  votingHours: number;
  resubmitHours: number;
  suspensionDays: number;
};

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** How the weekly loop is timed. Changes apply from the next round on. */
export function LoopSettingsForm({ groupId, initial }: { groupId: string; initial: Values }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("update_loop_settings", {
      p_group: groupId,
      p_fields: {
        week_start_dow: values.weekStartDow,
        week_start_time: values.weekStartTime,
        proposal_deadline_hours: values.proposalDeadlineHours,
        voting_hours: values.votingHours,
        resubmit_hours: values.resubmitHours,
        suspension_days: values.suspensionDays,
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

  const hours = (key: "proposalDeadlineHours" | "votingHours" | "resubmitHours", max: number) => (
    <input
      id={key}
      type="number"
      inputMode="numeric"
      min={1}
      max={max}
      className={controlClass}
      value={values[key]}
      onChange={(e) => set(key, Number(e.target.value))}
    />
  );

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="grid grid-cols-2 gap-4">
        <Field id="weekStartDow" label="Week starts on">
          <select
            id="weekStartDow"
            className={controlClass}
            value={values.weekStartDow}
            onChange={(e) => set("weekStartDow", Number(e.target.value))}
          >
            {DAYS.map((day, i) => (
              <option key={day} value={i + 1}>
                {day}
              </option>
            ))}
          </select>
        </Field>
        <Field id="weekStartTime" label="At">
          <input
            id="weekStartTime"
            type="time"
            className={controlClass}
            value={values.weekStartTime}
            onChange={(e) => set("weekStartTime", e.target.value)}
          />
        </Field>
      </div>

      <Field id="proposalDeadlineHours" label="Hours to propose" hint="From the start of the week. 36 means Tuesday evening.">
        {hours("proposalDeadlineHours", 120)}
      </Field>
      <Field id="votingHours" label="Hours to vote">
        {hours("votingHours", 168)}
      </Field>
      <Field id="resubmitHours" label="Hours for a new idea after a rejection">
        {hours("resubmitHours", 72)}
      </Field>
      <Field id="suspensionDays" label="No voting after a missed proposal, for" hint="Applies to the organizer who misses the deadline.">
        <select
          id="suspensionDays"
          className={controlClass}
          value={values.suspensionDays}
          onChange={(e) => set("suspensionDays", Number(e.target.value))}
        >
          <option value={7}>1 week</option>
          <option value={14}>2 weeks</option>
        </select>
      </Field>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-success">
          Saved. Applies from the next week on.
        </p>
      )}
      <Button type="submit" variant="outline" size="lg" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Saving…" : "Save rotation settings"}
      </Button>
    </form>
  );
}
