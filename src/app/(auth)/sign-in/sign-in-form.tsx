"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/browser";

type Props = { inviteToken?: string; next: string; linkExpired: boolean };

export function SignInForm({ inviteToken, next, linkExpired }: Props) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  // Read from the field itself: text typed before the page finished loading is in the
  // input but not yet in React's state.
  const emailInput = useRef<HTMLInputElement>(null);
  const typedEmail = () => emailInput.current?.value.trim() ?? email.trim();
  const [code, setCode] = useState("");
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
        setStep("code");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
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
        <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
          {pending ? "Sending…" : "Send code"}
        </Button>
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
