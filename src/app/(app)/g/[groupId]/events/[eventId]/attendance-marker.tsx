"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";

type Person = { id: string; name: string; status: string };

const OPTIONS = [
  { value: "attended", label: "Came" },
  { value: "missed", label: "Missed" },
  { value: "excused", label: "Excused" },
] as const;

/** One row per expected member with Came / Missed / Excused. Saves on tap. */
export function AttendanceMarker({ eventId, people }: { eventId: string; people: Person[] }) {
  const router = useRouter();
  const [statuses, setStatuses] = useState(() => Object.fromEntries(people.map((p) => [p.id, p.status])));
  const [error, setError] = useState<string | null>(null);

  async function mark(person: Person, status: string) {
    const previous = statuses[person.id];
    setStatuses((current) => ({ ...current, [person.id]: status }));
    setError(null);
    const { error: rpcError } = await createClient().rpc("mark_attendance", {
      p_event: eventId,
      p_user: person.id,
      p_status: status,
    });
    if (rpcError) {
      setStatuses((current) => ({ ...current, [person.id]: previous }));
      setError(messageFor(rpcError.message));
      return;
    }
    router.refresh();
  }

  return (
    <div>
      <ul className="divide-y">
        {people.map((person) => (
          <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="text-[16px] font-medium">{person.name}</span>
            <div role="group" aria-label={`Attendance for ${person.name}`} className="flex rounded-xl bg-muted p-1">
              {OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={statuses[person.id] === option.value}
                  onClick={() => mark(person, option.value)}
                  className={cn(
                    "h-9 min-w-[4.25rem] rounded-lg px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                    statuses[person.id] === option.value
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
