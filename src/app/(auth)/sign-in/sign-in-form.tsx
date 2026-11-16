"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/browser";

type Props = {
  inviteToken?: string;
  next: string;
  linkExpired: boolean;
  /** Local development only: fetch the emailed code and fill it in. */
  showDevCode?: boolean;
};

export function SignInForm({ inviteToken, next, linkExpired, showDevCode = false }: Props) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  // Read from the field itself: text typed before the page finished loading is in the
  // input but not yet in React's state.
  const emailInput = useRef<HTMLInputElement>(null);
  const typedEmail = () => emailInput.current?.value.trim() ?? email.trim();
  const [code, setCode] = useState("");
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(
    linkExpired ? "That link has expired or was already used. Request a new code." : null,
  );

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    const address = typedEmail();
    if (!address) {
      setError("Enter your email address.");
      return;
    }
    setEmail(address);
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/auth/request-code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: address, inviteToken, next }),
      });
      if (response.status === 429) {
        setError("Too many attempts. Wait a few minutes and try again.");
      } else if (!response.ok) {
        setError("Enter a valid email address.");
      } else {
        setDevCode(null);
        setRequestedAt(Date.now() - 2000);
        setStep("code");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  // Local development only: sign in straight away. The endpoint is a 404 anywhere else.
  async function signInWithoutCode() {
    const address = typedEmail();
    if (!address) {
      setError("Enter your email address.");
      return;
    }
    setEmail(address);
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/auth/dev-sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: address, inviteToken }),
      });
      if (response.ok) {
        router.replace(next);
        router.refresh();
        return;
      }
      setError(
        response.status === 403
          ? "No account or invitation for that address. Next Up is invite-only."
          : "Couldn't sign in. Check that local Supabase is running.",
      );
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
    setPending(false);
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const { error: verifyError } = await createClient().auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code,
      type: "email",
    });
    if (verifyError) {
      // A failed request has no HTTP status; a rejected code does.
      setError(
        verifyError.status
          ? "That code is wrong or has expired."
          : "Couldn't reach the server. Check your connection and try again.",
      );
      setPending(false);
      return;
    }
    router.replace(next);
    router.refresh();
  }

  // Local development only: the code was "emailed" to the mail catcher on this machine.
  // Fetch it and fill it in, so there is no inbox to open. The endpoint is a 404 anywhere else.
  useEffect(() => {
    if (!showDevCode || step !== "code" || requestedAt === null || devCode) return;
    let cancelled = false;
    let attempts = 0;

    async function poll() {
      attempts += 1;
      try {
        const query = new URLSearchParams({ email: email.trim().toLowerCase(), since: String(requestedAt) });
        const response = await fetch(`/api/v1/auth/dev-code?${query}`);
        const payload = response.ok ? await response.json() : { code: null };
        if (cancelled) return;
        if (payload.code) {
          setDevCode(payload.code);
          setCode(payload.code);
          return;
        }
      } catch {
        // Try again below.
      }
      if (!cancelled && attempts < 20) timer = setTimeout(poll, 500);
    }

    let timer = setTimeout(poll, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showDevCode, step, requestedAt, devCode, email]);

  if (step === "email") {
    return (
      <form onSubmit={requestCode} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            ref={emailInput}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 text-base"
            aria-describedby={error ? "form-error" : undefined}
          />
        </div>
        {error && (
          <p id="form-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {showDevCode && (
          <Button type="button" size="lg" className="h-12 w-full text-base" disabled={pending} onClick={signInWithoutCode}>
            {pending ? "Signing in…" : "Sign in without a code"}
          </Button>
        )}
        <Button
          type="submit"
          size="lg"
          variant={showDevCode ? "outline" : "default"}
          className="h-12 w-full text-base"
          disabled={pending}
        >
          {pending ? "Sending…" : "Send code"}
        </Button>
        {showDevCode && (
          <p className="text-center text-xs text-muted-foreground">
            Signing in without a code works in local development only.
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          className="h-11 w-full"
          onClick={() => {
            const address = typedEmail();
            if (!address) {
              setError("Enter your email address first.");
              return;
            }
            setEmail(address);
            setError(null);
            setStep("code");
          }}
        >
          I already have a code
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={verifyCode} className="space-y-4" noValidate>
      <p className="text-sm text-muted-foreground" role="status">
        If <span className="font-medium text-foreground">{email.trim()}</span> can sign in, a
        6-digit code is on its way. Check your inbox.
      </p>
      <div className="space-y-2">
        <Label htmlFor="code">Code</Label>
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          className="h-14 text-center text-2xl tracking-[0.4em]"
          aria-describedby={error ? "form-error" : undefined}
        />
      </div>
      {showDevCode && (
        <p role="status" className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
          {devCode
            ? `Code ${devCode} is filled in. Press Sign in. This happens in local development only.`
            : "Fetching the code from the local inbox…"}
        </p>
      )}
      {error && (
        <p id="form-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending || code.length !== 6}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="h-11 w-full"
        onClick={() => {
          setStep("email");
          setCode("");
          setError(null);
        }}
      >
        Use a different email
      </Button>
    </form>
  );
}
