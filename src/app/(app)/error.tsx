"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

/** Shown when a screen fails to load. The details go to the console, not to the person. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[70dvh] max-w-sm flex-col justify-center gap-6 px-6 text-center" role="alert">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="text-muted-foreground">This screen couldn&apos;t be loaded. Nothing you did was lost.</p>
      </div>
      <div className="space-y-2">
        <Button size="lg" className="h-12 w-full text-base" onClick={reset}>
          Try again
        </Button>
        <Link href="/" className={buttonVariants({ variant: "ghost", size: "lg", className: "h-12 w-full text-base" })}>
          Go home
        </Link>
      </div>
    </main>
  );
}
