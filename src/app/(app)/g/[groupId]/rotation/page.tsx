import type { Metadata } from "next";
import { Avatar } from "@/components/avatar";
import { PageHeader } from "@/components/page-header";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { Member } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";

export const metadata: Metadata = { title: "Rotation" };

type Overview = {
  current: { round_id: string; organizer_id: string | null; original_organizer_id: string | null; status: string } | null;
  done: string[];
  remaining: string[];
  history: {
    round_id: string;
    week_start: string;
    status: string;
    miss_reason: string | null;
    organizer_id: string | null;
    original_organizer_id: string | null;
  }[];
};

function outcome(row: Overview["history"][number]): string {
  switch (row.status) {
    case "approved":
      return "Activity approved";
    case "voting":
      return "Voting";
    case "awaiting_proposal":
      return "Waiting for an idea";
    case "abandoned":
      return "Open for anyone";
    default:
      return row.miss_reason === "all_rejected"
        ? "Missed: no idea passed"
        : row.miss_reason === "organizer_failed"
          ? "Missed: organizer didn't propose"
          : "Missed: nobody took it";
  }
}

function People({ ids, members }: { ids: string[]; members: Member[] }) {
  const people = ids
    .map((id) => members.find((m) => m.profile.id === id))
    .filter((m): m is Member => !!m)
    // Alphabetical on purpose: the real upcoming order is a surprise.
    .sort((a, b) => a.profile.display_name.localeCompare(b.profile.display_name));
  if (people.length === 0) return <p className="text-[15px] text-muted-foreground">Nobody.</p>;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2">
      {people.map((m) => (
        <li key={m.profile.id} className="flex items-center gap-2 text-[15px]">
          <Avatar name={m.profile.display_name} id={m.profile.id} url={m.avatarUrl} size={28} />
          {m.profile.display_name}
        </li>
      ))}
    </ul>
  );
}

export default async function RotationPage({ params }: PageProps<"/g/[groupId]/rotation">) {
  const { groupId } = await params;
  const { group, members } = await getGroupContext(groupId);
  const supabase = await createClient();
  const [{ data }, { data: skipped }] = await Promise.all([
    supabase.rpc("rotation_overview", { p_group: group.id }),
    supabase.from("skipped_weeks").select("week_start").eq("group_id", group.id),
  ]);
  const overview = (data ?? { current: null, done: [], remaining: [], history: [] }) as Overview;
  const name = (id: string | null) => members.find((m) => m.profile.id === id)?.profile.display_name ?? "A former member";
  const weekLabel = (date: string) => formatDay(new Date(`${date}T12:00:00Z`), "UTC");

  const rows = [
    ...overview.history.map((h) => ({ week: h.week_start, who: name(h.organizer_id ?? h.original_organizer_id), what: outcome(h), note:
        h.organizer_id && h.original_organizer_id && h.organizer_id !== h.original_organizer_id
          ? `took over from ${name(h.original_organizer_id)}`
          : null })),
    ...(skipped ?? []).map((s) => ({ week: s.week_start, who: "Nobody", what: "Skipped", note: null })),
  ].sort((a, b) => b.week.localeCompare(a.week));

  return (
    <>
      <PageHeader
        title="Rotation"
        subtitle="Everyone organizes once before anyone goes twice. The order is random, and nobody sees it in advance."
        backHref={`/g/${group.id}`}
      />

      <section className="mb-4 rounded-card bg-card p-5">
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Still to come this round</h2>
        <People ids={overview.remaining} members={members} />
      </section>

      <section className="mb-4 rounded-card bg-card p-5">
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Already had their turn</h2>
        <People ids={overview.done} members={members} />
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mt-8 mb-3 px-1 text-lg font-semibold tracking-tight">
          History
        </h2>
        {rows.length === 0 ? (
          <p className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
            No weeks yet. Next Up picks the first organizer at the start of next week.
          </p>
        ) : (
          <ul className="divide-y overflow-hidden rounded-card bg-card">
            {rows.map((row) => (
              <li key={row.week} className="px-5 py-3">
                <p className="text-sm text-muted-foreground">Week of {weekLabel(row.week)}</p>
                <p className="text-[16px] font-medium">
                  {row.who}
                  {row.note && <span className="font-normal text-muted-foreground"> ({row.note})</span>}
                </p>
                <p className="text-sm text-muted-foreground">{row.what}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
