"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, useSyncExternalStore } from "react";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { fieldErrors, groupSchema } from "@/lib/validation";

type Values = { name: string; description: string; timezone: string; currency: string };

type Props = {
  /** Present when editing an existing group; absent when creating one. */
  groupId?: string;
  initial: Values;
};

const CURRENCIES = ["CHF", "EUR", "USD", "GBP"];

const NONE: string[] = [];
let cachedZones: string[] | null = null;
const neverChanges = () => () => {};
const noTimezones = () => NONE;
const browserTimezones = () => (cachedZones ??= Intl.supportedValuesOf("timeZone"));

export function GroupForm({ groupId, initial }: Props) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);

  // The server and the browser know slightly different lists of timezones, so the list is
  // only filled in by the browser; until then the select holds just the current value.
  const known = useSyncExternalStore(neverChanges, browserTimezones, noTimezones);
  const timezones = known.includes(values.timezone) ? known : [values.timezone, ...known];
  const currencies = CURRENCIES.includes(initial.currency) ? CURRENCIES : [initial.currency, ...CURRENCIES];

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    const parsed = groupSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setPending(true);

    const supabase = createClient();
    const args = {
      p_name: parsed.data.name,
      p_description: parsed.data.description,
      p_timezone: parsed.data.timezone,
      p_currency: parsed.data.currency,
    };
    const { data, error } = groupId
      ? await supabase.rpc("update_group", { p_group: groupId, ...args })
      : await supabase.rpc("create_group", args);

    if (error) {
      setFormError(messageFor(error.message));
      setPending(false);
      return;
    }

    if (groupId) {
      setSaved(true);
      setPending(false);
      router.refresh();
    } else {
      router.replace(`/g/${data}`);
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <Field id="name" label="Name" error={errors.name}>
        <input
          id="name"
          className={controlClass}
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
          maxLength={60}
          autoComplete="off"
          placeholder="The Thursday Club"
          aria-invalid={!!errors.name}
          required
        />
      </Field>

      <Field id="description" label="Description" hint="Optional. What is this group about?" error={errors.description}>
        <textarea
          id="description"
          className={`${controlClass} h-24 resize-none py-3`}
          value={values.description}
          onChange={(e) => set("description", e.target.value)}
          maxLength={280}
          aria-invalid={!!errors.description}
        />
      </Field>

      <Field
        id="timezone"
        label="Timezone"
        hint="Weeks start on Monday in this timezone."
        error={errors.timezone}
      >
        <select
          id="timezone"
          className={controlClass}
          value={values.timezone}
          onChange={(e) => set("timezone", e.target.value)}
          aria-invalid={!!errors.timezone}
        >
          {timezones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </Field>

      <Field id="currency" label="Currency" hint="Used for activity cost estimates." error={errors.currency}>
        <select
          id="currency"
          className={controlClass}
          value={values.currency}
          onChange={(e) => set("currency", e.target.value)}
        >
          {currencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </Field>

      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {formError}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-success">
          Saved.
        </p>
      )}

      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Saving…" : groupId ? "Save changes" : "Create group"}
      </Button>
    </form>
  );
}
