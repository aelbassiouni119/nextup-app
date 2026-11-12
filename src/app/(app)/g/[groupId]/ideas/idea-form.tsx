"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { CATEGORIES } from "@/lib/categories";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

export type IdeaValues = {
  id?: string;
  title: string;
  description: string;
  link: string;
  location: string;
  cost: string;
  currency: string;
  category: string;
};

type Props = {
  groupId: string;
  currency: string;
  /** Present when editing; absent for a new idea. */
  idea?: IdeaValues;
  /** Called after saving or cancelling an edit. */
  onDone?: () => void;
};

const EMPTY = (currency: string): IdeaValues => ({ title: "", description: "", link: "", location: "", cost: "", currency, category: "" });

/** Add an idea (a button that opens the form) or edit one (the form itself). */
export function IdeaForm({ groupId, currency, idea, onDone }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(!!idea);
  const [values, setValues] = useState<IdeaValues>(idea ?? EMPTY(currency));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: keyof IdeaValues, value: string) => setValues((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.title.trim()) return setError("Give the idea a name.");
    if (values.link && !/^https?:\/\/\S+$/i.test(values.link.trim())) return setError("Use a full link starting with https://");
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("save_idea", {
      p_group: groupId,
      p_idea: idea?.id ?? null,
      p_fields: {
        title: values.title,
        description: values.description,
        link: values.link.trim(),
        location: values.location,
        cost_per_person: values.cost === "" ? null : Number(values.cost),
        currency: values.currency,
        category: values.category,
      },
    });
    setPending(false);
    if (rpcError) return setError(messageFor(rpcError.message));
    if (!idea) {
      setValues(EMPTY(currency));
      setOpen(false);
    }
    onDone?.();
    router.refresh();
  }

  if (!open) {
    return (
      <Button size="lg" className="h-12 w-full text-base" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add an idea
      </Button>
    );
  }

  const prefix = idea?.id ?? "new";
  return (
    <form onSubmit={submit} className="space-y-4 rounded-card bg-card p-5" noValidate>
      <Field id={`${prefix}-title`} label="What">
        <input id={`${prefix}-title`} className={controlClass} value={values.title} onChange={(e) => set("title", e.target.value)} maxLength={80} placeholder="Escape room" autoFocus={!idea} />
      </Field>
      <Field id={`${prefix}-description`} label="Description (optional)">
        <textarea id={`${prefix}-description`} className={`${controlClass} h-20 resize-none py-3`} value={values.description} onChange={(e) => set("description", e.target.value)} maxLength={1000} />
      </Field>
      <Field id={`${prefix}-category`} label="Kind (optional)">
        <select id={`${prefix}-category`} className={controlClass} value={values.category} onChange={(e) => set("category", e.target.value)}>
          <option value="">Not set</option>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`${prefix}-location`} label="Where (optional)">
        <input id={`${prefix}-location`} className={controlClass} value={values.location} onChange={(e) => set("location", e.target.value)} maxLength={200} />
      </Field>
      <Field id={`${prefix}-link`} label="Link (optional)">
        <input id={`${prefix}-link`} type="url" inputMode="url" autoCapitalize="none" className={controlClass} value={values.link} onChange={(e) => set("link", e.target.value)} placeholder="https://" />
      </Field>
      <Field id={`${prefix}-cost`} label={`Cost per person in ${values.currency} (optional)`}>
        <input id={`${prefix}-cost`} type="number" inputMode="decimal" min={0} step="0.5" className={controlClass} value={values.cost} onChange={(e) => set("cost", e.target.value)} />
      </Field>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="lg" className="h-12 flex-1 text-base" disabled={pending}>
          {pending ? "Saving…" : idea ? "Save changes" : "Save idea"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          className="h-12 text-base"
          onClick={() => {
            setOpen(false);
            setError(null);
            onDone?.();
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
