"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";

type Props = {
  /** Name of the database function to call. */
  fn: string;
  args: Record<string, unknown>;
  children: ReactNode;
  variant?: "default" | "outline" | "secondary" | "ghost" | "destructive";
  className?: string;
  /** Ask first. Use for anything that is hard to undo or that starts a group vote. */
  confirm?: { title: string; description: string; confirmLabel: string; destructive?: boolean };
  /** Where to go afterwards. Stays on the page (and reloads its data) when omitted. */
  redirectTo?: string;
  disabled?: boolean;
};

/** A button that runs one database action, then refreshes the screen. */
export function RpcButton({ fn, args, children, variant = "default", className, confirm, redirectTo, disabled }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  async function run(): Promise<string | void> {
    setPending(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc(fn, args);
    setPending(false);
    if (rpcError) {
      const message = messageFor(rpcError.message);
      setError(message);
      return message;
    }
    if (redirectTo) router.push(redirectTo);
    router.refresh();
  }

  return (
    <div className="w-full">
      <Button
        variant={variant}
        size="lg"
        className={cn("h-12 w-full text-base", className)}
        disabled={pending || disabled}
        onClick={() => (confirm ? setAsking(true) : void run())}
      >
        {pending ? "Working…" : children}
      </Button>
      {error && !asking && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {confirm && (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          destructive={confirm.destructive}
          onConfirm={run}
        />
      )}
    </div>
  );
}
