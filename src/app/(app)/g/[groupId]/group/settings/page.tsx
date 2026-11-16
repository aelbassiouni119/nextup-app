import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GroupForm } from "@/components/group-form";
import { RpcButton } from "@/components/loop/rpc-button";
import { PageHeader } from "@/components/page-header";
import { formatDay, zonedParts, zonedTimeToUtc } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { getNow } from "@/server/data/loop";
import { AlbumForm } from "./album-form";
import { LoopSettingsForm } from "./loop-settings-form";

export const metadata: Metadata = { title: "Group settings" };

const WEEKS_AHEAD = 8;

/** The next week starts that have not begun yet, as local dates (YYYY-MM-DD). */
function upcomingWeekStarts(now: Date, timezone: string, dow: number, time: string): string[] {
  const today = zonedParts(now, timezone).date;
  const cursor = new Date(`${today}T12:00:00Z`);
  const starts: string[] = [];
  for (let i = 0; starts.length < WEEKS_AHEAD && i < 7 * (WEEKS_AHEAD + 2); i++) {
    const date = cursor.toISOString().slice(0, 10);
    const isoDow = ((cursor.getUTCDay() + 6) % 7) + 1;
    if (isoDow === dow && zonedTimeToUtc(date, time.slice(0, 5), timezone) > now) starts.push(date);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return starts;
}

export default async function SettingsPage({ params }: PageProps<"/g/[groupId]/group/settings">) {
  const { groupId } = await params;
  const { group, role, members } = await getGroupContext(groupId);
  if (!canManage(role)) notFound();

  const supabase = await createClient();
  const [now, { data: skippedRows }] = await Promise.all([
    getNow(),
    supabase.from("skipped_weeks").select("week_start").eq("group_id", group.id),
  ]);
  const skipped = new Set((skippedRows ?? []).map((s) => s.week_start));
  const weeks = upcomingWeekStarts(now, group.timezone, group.week_start_dow, group.week_start_time);

  return (
    <>
      <PageHeader title="Settings" backHref={`/g/${group.id}/group`} />

      <h2 className="mb-3 px-1 text-lg font-semibold tracking-tight">Group</h2>
      <GroupForm
        groupId={group.id}
        initial={{
          name: group.name,
          description: group.description ?? "",
          timezone: group.timezone,
          currency: group.currency,
        }}
      />

      <h2 className="mt-10 mb-3 px-1 text-lg font-semibold tracking-tight">Apple Shared Album</h2>
      <AlbumForm groupId={group.id} initial={group.shared_album_url ?? ""} />

      <h2 className="mt-10 mb-3 px-1 text-lg font-semibold tracking-tight">Weekly rotation</h2>
      {!group.loop_started_at && (
        <section className="mb-5 rounded-card bg-card p-5">
          <p className="mb-4 text-[15px] text-muted-foreground">
            {members.length < 3
              ? `The rotation needs at least 3 members. You have ${members.length}.`
              : "Not started yet. After you start it, Next Up picks the first organizer at the start of next week."}
          </p>
          <RpcButton
            fn="start_loop"
            args={{ p_group: group.id }}
            disabled={members.length < 3}
            confirm={{
              title: "Start the weekly rotation?",
              description:
                "From next week on, Next Up picks one member every week to propose an activity. Whoever misses the deadline can't vote for a while.",
              confirmLabel: "Start",
            }}
          >
            Start the weekly rotation
          </RpcButton>
        </section>
      )}

      <LoopSettingsForm
        groupId={group.id}
        initial={{
          weekStartDow: group.week_start_dow,
          weekStartTime: group.week_start_time.slice(0, 5),
          proposalDeadlineHours: group.proposal_deadline_hours,
          votingHours: group.voting_hours,
          resubmitHours: group.resubmit_hours,
          suspensionDays: group.suspension_days,
        }}
      />

      <h2 className="mt-10 mb-1 px-1 text-lg font-semibold tracking-tight">Skip a week</h2>
      <p className="mb-3 px-1 text-[15px] text-muted-foreground">
        For holidays. A skipped week has no organizer and counts against nobody. Everyone can see it.
      </p>
      <ul className="divide-y overflow-hidden rounded-card bg-card">
        {weeks.map((week) => (
          <li key={week} className="flex min-h-16 items-center justify-between gap-3 px-5 py-2">
            <div>
              <p className="text-[16px] font-medium">Week of {formatDay(new Date(`${week}T12:00:00Z`), "UTC")}</p>
              {skipped.has(week) && <p className="text-sm text-muted-foreground">Skipped</p>}
            </div>
            <div className="w-28">
              <RpcButton
                fn={skipped.has(week) ? "unskip_week" : "skip_week"}
                args={{ p_group: group.id, p_week_start: week }}
                variant="outline"
                className="h-11 text-[15px]"
              >
                {skipped.has(week) ? "Undo" : "Skip"}
              </RpcButton>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
