"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { controlClass } from "@/components/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { forgetThisDevice } from "@/lib/push-client";

/** Download everything the app holds about you, or delete the account. */
export function AccountControls({ email }: { email: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === email.toLowerCase();

  async function remove(event: FormEvent) {
    event.preventDefault();
    if (!matches) return;
    setPending(true);
    setError(null);
    await forgetThisDevice();
    const response = await fetch("/api/v1/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmEmail: typed }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      setPending(false);
      setError(
        payload.error === "owner_required"
          ? "You own a group that still has other members. Transfer ownership under Group, then Members, or remove them first."
          : "Couldn't delete the account. Try again.",
      );
      return;
    }
    router.replace("/sign-in");
    router.refresh();
  }

  return (
    <section className="mt-10" aria-labelledby="account-heading">
      <h2 id="account-heading" className="mb-3 px-1 text-lg font-semibold tracking-tight">
        Your data
      </h2>
      <div className="space-y-3 rounded-card bg-card p-5">
        <a href="/api/v1/account/export" className={buttonVariants({ variant: "outline", size: "lg", className: "h-12 w-full text-base" })}>
          Download my data
        </a>
        <p className="text-sm text-muted-foreground">
          A file with everything you wrote or that is about you alone: profile, groups, proposals, votes, attendance, ideas
          and a list of your photos.
        </p>

        {!open ? (
          <Button variant="destructive" size="lg" className="h-12 w-full text-base" onClick={() => setOpen(true)}>
            Delete account
          </Button>
        ) : (
          <form onSubmit={remove} className="space-y-3 border-t pt-4" noValidate>
            <p className="text-[15px] font-semibold">Delete your account?</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>You leave every group. A week you were organizing opens for someone else.</li>
              <li>Next Up removes your profile, votes, requests, notifications and hidden-gallery devices.</li>
              <li>Photos you uploaded stay in your groups, without your name. Delete them first if you want them gone.</li>
              <li>This can&apos;t be undone. To come back you need a new invitation.</li>
            </ul>
            <label htmlFor="confirm-email" className="block text-sm font-medium">
              Type your email address to confirm
            </label>
            <input
              id="confirm-email"
              type="email"
              autoCapitalize="none"
              autoComplete="off"
              className={controlClass}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant="destructive" size="lg" className="h-12 flex-1 text-base" disabled={!matches || pending}>
                {pending ? "Deleting…" : "Delete my account"}
              </Button>
              <Button type="button" variant="ghost" size="lg" className="h-12 text-base" onClick={() => { setOpen(false); setTyped(""); setError(null); }}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
