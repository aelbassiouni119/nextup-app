import type { BallotView } from "@/lib/loop-types";

/**
 * Progress of a vote towards its threshold. The line marks how many Yes votes are needed;
 * people who have not voted are the empty part, because not voting counts against it.
 */
export function BallotBar({ ballot }: { ballot: BallotView }) {
  const total = Math.max(ballot.voters, 1);
  const pct = (n: number) => `${(n / total) * 100}%`;
  const waiting = ballot.voters - ballot.yes - ballot.no;

  return (
    <div>
      <div className="relative h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="absolute inset-y-0 left-0 bg-success" style={{ width: pct(ballot.yes) }} />
        <div className="absolute inset-y-0 right-0 bg-destructive/70" style={{ width: pct(ballot.no) }} />
        <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: pct(ballot.threshold) }} />
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">
          {ballot.yes} of {ballot.threshold} Yes needed
        </span>{" "}
        · {ballot.no} No · {waiting} not voted
      </p>
    </div>
  );
}
