"use client";

import { useState } from "react";
import { controlClass } from "@/components/field";

type Props = { members: { name: string; email: string }[]; currentEmail: string };

/**
 * LOCAL DEVELOPMENT ONLY: act as another member without signing out and in again.
 * It is only rendered when code-free sign-in is available, and the endpoint it calls is a
 * 404 in a real deployment.
 */
export function DevMemberSwitch({ members, currentEmail }: Props) {
  const [error, setError] = useState<string | null>(null);

  async function switchTo(email: string) {
    setError(null);
    const response = await fetch("/api/v1/auth/dev-sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    if (!response?.ok) return setError("Couldn't switch. Try again.");
    // A full reload: every screen must be rebuilt for the other person.
    window.location.reload();
  }

  return (
    <section className="mb-8 rounded-card bg-muted p-5">
      <label htmlFor="dev-member" className="text-[15px] font-semibold">
        Local development: act as
      </label>
      <select
        id="dev-member"
        className={`${controlClass} mt-2`}
        value={currentEmail}
        onChange={(event) => switchTo(event.target.value)}
      >
        {members.map((member) => (
          <option key={member.email} value={member.email}>
            {member.name}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
