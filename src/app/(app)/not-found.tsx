import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6 text-center">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Nothing here</h1>
        <p className="text-muted-foreground">
          This page doesn&apos;t exist, or it belongs to a group you&apos;re not in.
        </p>
      </div>
      <Link href="/" className={buttonVariants({ size: "lg", className: "h-12 w-full text-base" })}>
        Go to your groups
      </Link>
    </main>
  );
}
