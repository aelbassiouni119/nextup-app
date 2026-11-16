"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";

/** The link to the group's Apple Shared Album. Only a link: nothing is read from iCloud. */
export function AlbumForm({ groupId, initial }: { groupId: string; initial: string }) {
  const router = useRouter();
  const [url, setUrl] = useState(initial);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setNote(null);
    const { error } = await createClient().rpc("set_shared_album", { p_group: groupId, p_url: url });
    setPending(false);
    if (error) {
      setNote({
        kind: "error",
        text: error.message === "invalid_input" ? "Paste the album's iCloud link. It starts with https://www.icloud.com/ or https://share.icloud.com/" : messageFor(error.message),
      });
      return;
    }
    setNote({ kind: "ok", text: url.trim() ? "Saved." : "Link removed." });
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field id="album-url" label="Album link" hint="In Photos, open the Shared Album, tap the people icon, turn on Public Website, then copy the link.">
        <input
          id="album-url"
          type="url"
          inputMode="url"
          autoCapitalize="none"
          className={controlClass}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.icloud.com/sharedalbum/…"
        />
      </Field>
      <p className="px-1 text-sm text-muted-foreground">
        Next Up can open your album, but cannot read or sync it, because Apple offers no way to do that. Photos you move to
        hidden here stay in the Apple album if they were already added there.
      </p>
      {note && (
        <p role={note.kind === "error" ? "alert" : "status"} className={`text-sm ${note.kind === "error" ? "text-destructive" : "text-success"}`}>
          {note.text}
        </p>
      )}
      <Button type="submit" variant="outline" size="lg" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Saving…" : "Save album link"}
      </Button>
    </form>
  );
}
