"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Avatar } from "@/components/avatar";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { fieldErrors, profileSchema } from "@/lib/validation";

type Props = {
  userId: string;
  initial: { displayName: string; bio: string };
  email: string;
  avatarUrl: string | null;
};

export function ProfileForm({ userId, initial, email, avatarUrl }: Props) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [bio, setBio] = useState(initial.bio);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [photoPending, setPhotoPending] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setSaved(false);

    const parsed = profileSchema.safeParse({ displayName, bio });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setPending(true);

    const { error } = await createClient().rpc("update_profile", {
      p_display_name: parsed.data.displayName,
      p_bio: parsed.data.bio,
    });
    setPending(false);

    if (error) {
      setFormError(messageFor(error.message));
      return;
    }
    setSaved(true);
    router.refresh();
  }

  async function changePhoto(method: "POST" | "DELETE", file?: File) {
    setPhotoPending(true);
    setPhotoError(null);
    try {
      const body = new FormData();
      if (file) body.append("file", file);
      const response = await fetch("/api/v1/profile/avatar", {
        method,
        body: method === "POST" ? body : undefined,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setPhotoError(messageFor(payload.error));
      } else {
        router.refresh();
      }
    } catch {
      setPhotoError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPhotoPending(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function onFileChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void changePhoto("POST", file);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 rounded-card bg-card p-5">
        <Avatar name={displayName || email} id={userId} url={avatarUrl} size={72} />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={() => fileInput.current?.click()}
              disabled={photoPending}
            >
              {photoPending ? "Uploading…" : avatarUrl ? "Change photo" : "Add photo"}
            </Button>
            {avatarUrl && (
              <Button
                type="button"
                variant="ghost"
                className="h-11"
                onClick={() => changePhoto("DELETE")}
                disabled={photoPending}
              >
                Remove
              </Button>
            )}
          </div>
          {photoError && (
            <p role="alert" className="text-sm text-destructive">
              {photoError}
            </p>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="Choose a profile photo"
            onChange={onFileChosen}
          />
        </div>
      </div>

      <form onSubmit={save} className="space-y-5" noValidate>
        <Field id="display-name" label="Name" error={errors.displayName}>
          <input
            id="display-name"
            className={controlClass}
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setSaved(false);
            }}
            maxLength={40}
            autoComplete="name"
            aria-invalid={!!errors.displayName}
            required
          />
        </Field>

        <Field id="bio" label="Bio" hint="Optional. Up to 160 characters." error={errors.bio}>
          <textarea
            id="bio"
            className={`${controlClass} h-24 resize-none py-3`}
            value={bio}
            onChange={(e) => {
              setBio(e.target.value);
              setSaved(false);
            }}
            maxLength={160}
            aria-invalid={!!errors.bio}
          />
        </Field>

        <Field id="email" label="Email" hint="You sign in with this address.">
          <input id="email" className={`${controlClass} text-muted-foreground`} value={email} readOnly />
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
          {pending ? "Saving…" : "Save profile"}
        </Button>
      </form>
    </div>
  );
}
