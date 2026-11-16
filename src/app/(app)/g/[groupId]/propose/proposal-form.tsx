"use client";

import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { CATEGORIES } from "@/lib/categories";
import { messageFor } from "@/lib/errors";
import { zonedTimeToUtc } from "@/lib/format";
import { clearLocalDraft, loadLocalDraft, saveLocalDraft } from "@/lib/local-draft";
import { createClient } from "@/lib/supabase/browser";

type Values = {
  title: string;
  description: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  mapUrl: string;
  eventUrl: string;
  cost: string;
  currency: string;
  notes: string;
  category: string;
};

type Props = {
  groupId: string;
  roundId: string;
  userId: string;
  timezone: string;
  initial: Values;
  /** The draft was just filled from a saved idea: what was typed here before no longer applies. */
  discardLocal?: boolean;
};

/** Fields behind "More details". */
const DETAIL_KEYS = ["description", "category", "endTime", "mapUrl", "eventUrl", "notes"] as const;

const CURRENCIES = ["CHF", "EUR", "USD", "GBP"];
const isUrl = (value: string) => /^https?:\/\/\S+$/i.test(value);

/** What must be right before the idea can go to a vote. Drafts skip this. */
function problems(v: Values, timezone: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!v.title.trim()) errors.title = "Give the activity a name.";
  if (!v.date) errors.date = "Pick a date.";
  if (!v.startTime) errors.startTime = "Pick a start time.";
  if (v.date && v.startTime && zonedTimeToUtc(v.date, v.startTime, timezone) <= new Date()) {
    errors.date = "Pick a date in the future.";
  }
  if (v.startTime && v.endTime && v.endTime <= v.startTime) errors.endTime = "The end must be after the start.";
  if (v.mapUrl && !isUrl(v.mapUrl)) errors.mapUrl = "Use a full link starting with https://";
  if (v.eventUrl && !isUrl(v.eventUrl)) errors.eventUrl = "Use a full link starting with https://";
  if (v.cost && !(Number(v.cost) >= 0)) errors.cost = "Enter an amount, or leave it empty.";
  return errors;
}

export function ProposalForm({ groupId, roundId, userId, timezone, initial, discardLocal = false }: Props) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState<"draft" | "submit" | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [showDetails, setShowDetails] = useState(() => DETAIL_KEYS.some((key) => initial[key] !== ""));
  const [restored, setRestored] = useState(false);
  const loaded = useRef(false);

  // What was typed on this device and not saved yet comes back after a reload. Read after
  // the first render, because the server cannot know what the browser has stored.
  useEffect(() => {
    if (discardLocal) {
      clearLocalDraft(localStorage, userId, roundId);
    } else {
      const local = loadLocalDraft(localStorage, userId, roundId);
      const differs = local && (Object.keys(initial) as (keyof Values)[]).some((key) => (local[key] ?? "") !== initial[key]);
      if (local && differs) {
        setValues({ ...initial, ...local });
        setShowDetails((open) => open || DETAIL_KEYS.some((key) => (local[key] ?? "") !== ""));
        setRestored(true);
      }
    }
    loaded.current = true;
    // Runs once: `initial` is the server's snapshot for this page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep every edit on the device, shortly after the person stops typing.
  useEffect(() => {
    if (!loaded.current) return;
    const timer = setTimeout(() => saveLocalDraft(localStorage, userId, roundId, values), 400);
    return () => clearTimeout(timer);
  }, [values, userId, roundId]);

  function discardRestored() {
    clearLocalDraft(localStorage, userId, roundId);
    setValues(initial);
    setRestored(false);
  }

  function set<K extends keyof Values>(key: K, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  /** Form fields as the database expects them. Date and time are in the group's timezone. */
  function fields() {
    const instant = (time: string) =>
      values.date && time ? zonedTimeToUtc(values.date, time, timezone).toISOString() : null;
    return {
      title: values.title,
      description: values.description,
      starts_at: instant(values.startTime),
      ends_at: instant(values.endTime),
      location: values.location,
      map_url: values.mapUrl.trim(),
      event_url: values.eventUrl.trim(),
      cost_per_person: values.cost === "" ? null : Number(values.cost),
      currency: values.currency,
      notes: values.notes,
      category: values.category,
    };
  }

  async function saveDraft(): Promise<string | null> {
    const { data, error } = await createClient().rpc("save_proposal_draft", { p_round: roundId, p_fields: fields() });
    if (error) {
      setFormError(messageFor(error.message));
      return null;
    }
    return data as string;
  }

  async function onSaveDraft() {
    setPending("draft");
    setFormError(null);
    const id = await saveDraft();
    setPending(null);
    if (id) {
      // The server has it now; the copy on this device is no longer needed.
      clearLocalDraft(localStorage, userId, roundId);
      setRestored(false);
      setSaved(true);
    }
  }

  function onSubmitClick() {
    setFormError(null);
    const found = problems(values, timezone);
    setErrors(found);
    if (DETAIL_KEYS.some((key) => found[key])) setShowDetails(true);
    if (Object.keys(found).length === 0) setConfirming(true);
  }

  async function submit(): Promise<string | void> {
    setPending("submit");
    const id = await saveDraft();
    if (!id) {
      setPending(null);
      return "Couldn't save the idea. Check the fields and try again.";
    }
    const { error } = await createClient().rpc("submit_proposal", { p_proposal: id });
    setPending(null);
    if (error) return messageFor(error.message);
    clearLocalDraft(localStorage, userId, roundId);
    router.push(`/g/${groupId}/week`);
    router.refresh();
  }

  const input = (key: keyof Values, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      id={key}
      className={controlClass}
      value={values[key]}
      onChange={(e) => set(key, e.target.value)}
      aria-invalid={!!errors[key]}
      aria-describedby={errors[key] ? `${key}-error` : undefined}
      {...props}
    />
  );

  return (
    <form className="space-y-5" noValidate onSubmit={(e) => e.preventDefault()}>
      {restored && (
        <p role="status" className="flex items-center justify-between gap-3 rounded-[14px] bg-muted px-4 py-3 text-sm">
          <span>Restored what you typed on this device.</span>
          <button type="button" onClick={discardRestored} className="shrink-0 font-medium text-primary underline-offset-4 hover:underline">
            Discard
          </button>
        </p>
      )}
      <Field id="title" label="What" error={errors.title}>
        {input("title", { maxLength: 80, placeholder: "Go-karting", autoComplete: "off" })}
      </Field>

      <Field id="date" label="Date" error={errors.date} hint="Can be any day, also after this week.">
        {input("date", { type: "date" })}
      </Field>

      <Field id="startTime" label="Starts" error={errors.startTime}>
        {input("startTime", { type: "time" })}
      </Field>

      <Field id="location" label="Where" hint="An address or a place name. People can open it in Maps.">
        {input("location", { maxLength: 200, placeholder: "Kartbahn, Hardstrasse 1, Zürich", autoComplete: "off" })}
      </Field>

      <div className="grid grid-cols-[1fr_7rem] gap-4">
        <Field id="cost" label="Cost per person" error={errors.cost} hint="Leave empty if unknown.">
          {input("cost", { type: "number", inputMode: "decimal", min: 0, step: "0.5", placeholder: "35" })}
        </Field>
        <Field id="currency" label="Currency">
          <select id="currency" className={controlClass} value={values.currency} onChange={(e) => set("currency", e.target.value)}>
            {(CURRENCIES.includes(values.currency) ? CURRENCIES : [values.currency, ...CURRENCIES]).map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="rounded-[14px] border">
        <button
          type="button"
          aria-expanded={showDetails}
          aria-controls="more-details"
          onClick={() => setShowDetails((open) => !open)}
          className="flex h-12 w-full items-center justify-between px-4 text-[16px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
        >
          More details
          <ChevronDown className={`size-5 text-muted-foreground transition-transform ${showDetails ? "rotate-180" : ""}`} aria-hidden />
        </button>
        <div id="more-details" hidden={!showDetails} className="space-y-5 border-t p-4">
          <Field id="description" label="Description" hint="Optional. What should people expect?">
            <textarea
              id="description"
              className={`${controlClass} h-28 resize-none py-3`}
              value={values.description}
              onChange={(e) => set("description", e.target.value)}
              maxLength={2000}
            />
          </Field>

          <Field id="category" label="Kind (optional)">
            <select id="category" className={controlClass} value={values.category} onChange={(e) => set("category", e.target.value)}>
              <option value="">Not set</option>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>

          <Field id="endTime" label="Ends (optional)" error={errors.endTime}>
            {input("endTime", { type: "time" })}
          </Field>

          <Field id="mapUrl" label="Map link (optional)" error={errors.mapUrl}>
            {input("mapUrl", { type: "url", inputMode: "url", autoCapitalize: "none", placeholder: "https://" })}
          </Field>

          <Field id="eventUrl" label="Booking or event link (optional)" error={errors.eventUrl}>
            {input("eventUrl", { type: "url", inputMode: "url", autoCapitalize: "none", placeholder: "https://" })}
          </Field>

          <Field id="notes" label="Practical notes (optional)" hint="What to bring, where to meet, …">
            <textarea
              id="notes"
              className={`${controlClass} h-24 resize-none py-3`}
              value={values.notes}
              onChange={(e) => set("notes", e.target.value)}
              maxLength={1000}
            />
          </Field>
        </div>
      </div>

      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {formError}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-success">
          Draft saved. You can come back to it.
        </p>
      )}

      <div className="space-y-3 pt-2">
        <Button type="button" size="lg" className="h-12 w-full text-base" disabled={pending !== null} onClick={onSubmitClick}>
          Submit for voting
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12 w-full text-base"
          disabled={pending !== null}
          onClick={onSaveDraft}
        >
          {pending === "draft" ? "Saving…" : "Save draft"}
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Put "${values.title.trim()}" to a vote?`}
        description="Everyone gets a notification and can vote Yes or No. It passes with more than half of the group. You can't edit it while the vote runs."
        confirmLabel="Submit"
        onConfirm={submit}
      />
    </form>
  );
}
