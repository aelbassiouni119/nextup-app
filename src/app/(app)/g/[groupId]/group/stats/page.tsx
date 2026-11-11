import { ChartNoAxesColumn } from "lucide-react";
import type { Metadata } from "next";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getGroupContext } from "@/server/data/group";

export const metadata: Metadata = { title: "Stats" };

type Row = {
  user_id: string;
  organized: number;
  attended: number;
  excused: number;
  missed: number;
  not_verified: number;
  proposals_missed: number;
  suspended_until: string | null;
};

const COLUMNS: { key: keyof Row; label: string }[] = [
  { key: "organized", label: "Organized" },
  { key: "attended", label: "Came" },
  { key: "excused", label: "Excused" },
  { key: "missed", label: "Missed" },
  { key: "proposals_missed", label: "No idea" },
];

export default async function StatsPage({ params }: PageProps<"/g/[groupId]/group/stats">) {
  const { groupId } = await params;
  const { group, members } = await getGroupContext(groupId);
  const supabase = await createClient();
  const { data } = await supabase.rpc("group_member_stats", { p_group: group.id });
  const stats = new Map(((data ?? []) as Row[]).map((row) => [row.user_id, row]));
  const anything = [...stats.values()].some((row) => COLUMNS.some(({ key }) => Number(row[key]) > 0));

  // Alphabetical, never by score: these are records, not a ranking.
  const people = [...members].sort((a, b) => a.profile.display_name.localeCompare(b.profile.display_name));

  return (
    <>
      <PageHeader
        title="Stats"
        subtitle="Who organized, who came, who was excused. Visible to everyone in the group."
        backHref={`/g/${group.id}/group`}
      />

      {!anything ? (
        <EmptyState
          icon={ChartNoAxesColumn}
          title="Nothing to count yet"
          body="Numbers appear after the first activity is finished, or the first proposal deadline is missed."
        />
      ) : (
        <ul className="space-y-3">
          {people.map((m) => {
            const row = stats.get(m.profile.id);
            if (!row) return null;
            return (
              <li key={m.profile.id} className="rounded-card bg-card p-5">
                <div className="mb-3 flex items-center gap-3">
                  <Avatar name={m.profile.display_name} id={m.profile.id} url={m.avatarUrl} size={36} />
                  <div className="min-w-0">
                    <p className="truncate text-[16px] font-semibold">{m.profile.display_name}</p>
                    {row.suspended_until && (
                      <p className="text-sm text-destructive">
                        Voting paused until {formatDay(new Date(row.suspended_until), group.timezone)}
                      </p>
                    )}
                  </div>
                </div>
                <dl className="grid grid-cols-5 gap-1 text-center">
                  {COLUMNS.map(({ key, label }) => (
                    <div key={key}>
                      <dd className="text-xl font-semibold tabular-nums">{row[key]}</dd>
                      <dt className="text-[11px] leading-tight text-muted-foreground">{label}</dt>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
