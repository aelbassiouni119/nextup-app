import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { confirmSignIn } from "./actions";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Landing page for the link in the sign-in email.
 * The token is only spent when the person presses the button, so mail scanners that
 * open links ahead of the reader cannot use it up.
 */
export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const params = await searchParams;
  const tokenHash = typeof params.token_hash === "string" ? params.token_hash : "";
  const next = typeof params.next === "string" ? params.next : "/";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in to Next Up</h1>
        <p className="text-muted-foreground">
          This signs you in on this device. If you use the app from your Home Screen, type the
          code from the email there instead.
        </p>
      </div>
      <form action={confirmSignIn}>
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="next" value={next} />
        <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={!tokenHash}>
          Continue
        </Button>
      </form>
    </main>
  );
}
