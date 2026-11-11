import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { JoinButton } from "./join-button";

export const metadata: Metadata = { title: "Invitation" };

type Peek = { group_name: string; email: string | null; valid: boolean; reason: string | null };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const supabase = await createClient();

  const [{ data: peek }, { data: auth }] = await Promise.all([
    supabase.rpc("peek_invitation", { p_token: token }),
    supabase.auth.getUser(),
  ]);
  const invitation = (peek as Peek[] | null)?.[0];
  const problem = !invitation ? "invite_invalid" : invitation.valid ? null : invitation.reason;

  const path = `/invite/${encodeURIComponent(token)}`;
  const signInHref = `/sign-in?invite=${encodeURIComponent(token)}&next=${encodeURIComponent(path)}`;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-8 px-6 py-10">
      <div className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">You&apos;re invited to</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {invitation?.group_name ?? "Next Up"}
        </h1>
        {!problem && (
          <p className="text-muted-foreground">
            A private group on Next Up, where one of you plans something to do together every week.
          </p>
        )}
      </div>

      {problem ? (
        <div className="space-y-4">
          <p role="alert" className="rounded-2xl bg-muted p-4 text-sm">
            {messageFor(problem)}
          </p>
          {auth.user && (
            <Link href="/" className={buttonVariants({ variant: "outline", size: "lg", className: "h-12 w-full text-base" })}>
              Go to your groups
            </Link>
          )}
        </div>
      ) : auth.user ? (
        <JoinButton token={token} groupName={invitation!.group_name} />
      ) : (
        <Link href={signInHref} className={buttonVariants({ size: "lg", className: "h-12 w-full text-base" })}>
          Sign in to join
        </Link>
      )}
    </main>
  );
}
