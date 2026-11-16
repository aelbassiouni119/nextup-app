import { UserRoundSearch } from "lucide-react";
import { Avatar } from "@/components/avatar";
import type { Member } from "@/lib/types";

type Props = {
  organizer: Member | undefined;
  /** Set when someone else was originally picked for this week. */
  replaced?: Member | undefined;
  isMe: boolean;
};

/** The most important thing on the home screen: who is organizing this week. */
export function OrganizerCard({ organizer, replaced, isMe }: Props) {
  return (
    <section
      aria-label="This week's organizer"
      className="mb-4 flex animate-in items-center gap-4 rounded-card bg-primary p-6 text-primary-foreground duration-500 fade-in zoom-in-95"
    >
      {organizer ? (
        <Avatar
          name={organizer.profile.display_name}
          id={organizer.profile.id}
          url={organizer.avatarUrl}
          size={72}
          className="ring-4 ring-citrus/60"
        />
      ) : (
        <span className="flex size-[72px] shrink-0 items-center justify-center rounded-full bg-primary-foreground/15">
          <UserRoundSearch className="size-8" aria-hidden />
        </span>
      )}
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] uppercase opacity-80">
          <span className="size-1.5 rounded-full bg-citrus" aria-hidden />
          This week&apos;s organizer
        </p>
        <p className="truncate text-[26px] leading-tight font-bold tracking-tight">
          {organizer ? (isMe ? "You" : organizer.profile.display_name) : "Nobody yet"}
        </p>
        <p className="text-[15px] opacity-90">
          {organizer ? (isMe ? "are organizing" : "is organizing") : "The week is open"}
          {organizer && replaced && `, taking over from ${replaced.profile.display_name}`}
        </p>
      </div>
    </section>
  );
}
