import type { Metadata } from "next";
import { safeNext } from "@/lib/safe-next";
import { devCodesEnabled } from "@/server/auth/dev-code";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const params = await searchParams;
  const invite = typeof params.invite === "string" ? params.invite : undefined;
  const next = safeNext(typeof params.next === "string" ? params.next : undefined);
  const linkExpired = params.error === "link_expired";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-8 px-6 py-10">
      <div className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">Next Up</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {invite ? "Join your friends" : "Welcome back"}
        </h1>
        <p className="text-muted-foreground">
          {invite
            ? "Enter your email and we'll send you a code to sign in."
            : "Next Up is invite-only. Enter the email you were invited with."}
        </p>
      </div>
      <SignInForm inviteToken={invite} next={next} linkExpired={linkExpired} showDevCode={devCodesEnabled()} />
    </main>
  );
}
