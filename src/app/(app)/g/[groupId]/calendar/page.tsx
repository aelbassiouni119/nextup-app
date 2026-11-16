import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { formatTime, zonedParts } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { getGroupContext } from "@/server/data/group";
import { getNow } from "@/server/data/loop";

export const metadata: Metadata = { title: "Calendar" };

type Item = {
  /** Local date in the group's timezone, YYYY-MM-DD. */
  date: string;
  time: string | null;
  label: string;
  detail: string;
  kind: "event" | "past" | "cancelled" | "pending" | "organizer" | "deadline";
  href: string;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** The dates shown in a month grid: whole weeks, Monday first. */
function gridDays(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = new Date(first);
  start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const days: string[] = [];
  for (const d = new Date(start); days.length < 42; d.setUTCDate(d.getUTCDate() + 1)) {
    if (days.length >= 35 && d.getUTCMonth() !== month - 1) break;
    days.push(ymd(d));
  }
  return days;
}

const DOT: Record<Item["kind"], string> = {
  event: "bg-primary",
  past: "bg-muted-foreground",
  cancelled: "bg-muted-foreground/40",
  pending: "bg-primary/40",
  organizer: "bg-success",
  deadline: "bg-destructive",
};

export default async function CalendarPage({ params, searchParams }: PageProps<"/g/[groupId]/calendar">) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { group, members } = await getGroupContext(groupId);
  const now = await getNow();
  const today = zonedParts(now, group.timezone).date;
  const base = `/g/${group.id}`;

  const requested = typeof query.m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.m) ? query.m : today.slice(0, 7);
  const [year, month] = requested.split("-").map(Number);
  const agenda = query.view === "agenda";
  const shift = (by: number) => {
    const d = new Date(Date.UTC(year, month - 1 + by, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  };
  const href = (m: string, view = agenda) => `${base}/calendar?m=${m}${view ? "&view=agenda" : ""}`;

  // A little more than the month, so events at its edges land on the right local day.
  const from = new Date(Date.UTC(year, month - 1, 1) - 2 * 86_400_000).toISOString();
  const to = new Date(Date.UTC(year, month, 1) + 2 * 86_400_000).toISOString();
  const supabase = await createClient();
  const [events, rounds, pending, ballots] = await Promise.all([
    supabase.from("events").select("id, title, starts_at, location, status").eq("group_id", group.id).gte("starts_at", from).lt("starts_at", to),
    supabase.from("weekly_rounds").select("id, starts_at, organizer_id, status, proposal_deadline").eq("group_id", group.id).gte("starts_at", from).lt("starts_at", to),
    supabase.from("activity_proposals").select("id, title, starts_at").eq("group_id", group.id).eq("status", "voting").gte("starts_at", from).lt("starts_at", to),
    supabase.from("ballots").select("id, kind, subject_id, closes_at").eq("group_id", group.id).eq("status", "open").gte("closes_at", from).lt("closes_at", to),
  ]);

  const name = (id: string | null) => members.find((m) => m.profile.id === id)?.profile.display_name;
  const local = (iso: string) => zonedParts(new Date(iso), group.timezone).date;
  const clock = (iso: string) => formatTime(new Date(iso), group.timezone);

  const items: Item[] = [
    ...(events.data ?? []).map((e): Item => ({
      date: local(e.starts_at),
      time: clock(e.starts_at),
      label: e.title,
      detail: e.status === "cancelled" ? "Cancelled" : (e.location ?? (e.status === "completed" ? "Done" : "Approved")),
      kind: e.status === "cancelled" ? "cancelled" : e.status === "completed" ? "past" : "event",
      href: `${base}/events/${e.id}`,
    })),
    ...(pending.data ?? []).map((p): Item => ({
      date: local(p.starts_at),
      time: clock(p.starts_at),
      label: p.title ?? "Proposed activity",
      detail: "Pending, the group is voting",
      kind: "pending",
      href: `${base}/week`,
    })),
    ...(rounds.data ?? []).map((r): Item => ({
      date: local(r.starts_at),
      time: null,
      label: r.organizer_id ? `${name(r.organizer_id) ?? "Someone"} organizes` : "Open week",
      detail: "Organizer week starts",
      kind: "organizer",
      href: `${base}/rotation`,
    })),
    ...(rounds.data ?? [])
      .filter((r) => r.status === "awaiting_proposal")
      .map((r): Item => ({
        date: local(r.proposal_deadline),
        time: clock(r.proposal_deadline),
        label: "Idea due",
        detail: `${name(r.organizer_id) ?? "The organizer"}'s proposal deadline`,
        kind: "deadline",
        href: `${base}/week`,
      })),
    ...(ballots.data ?? []).map((b): Item => ({
      date: local(b.closes_at),
      time: clock(b.closes_at),
      label: "Vote closes",
      detail: b.kind === "proposal" ? "This week's idea" : b.kind === "volunteer" ? "Volunteer request" : b.kind === "absence" ? "Absence request" : "Event change",
      kind: "deadline",
      // Votes about an event live on the event page; the others on the week page.
      href: b.kind === "event_change" || b.kind === "event_cancel" ? `${base}/events/${b.subject_id}` : `${base}/week`,
    })),
  ]
    .filter((item) => item.date.startsWith(requested))
    .sort((a, b) => (a.date + (a.time ?? "")).localeCompare(b.date + (b.time ?? "")));

  const byDay = new Map<string, Item[]>();
  for (const item of items) byDay.set(item.date, [...(byDay.get(item.date) ?? []), item]);
  const dayLabel = (date: string) => {
    const d = new Date(`${date}T12:00:00Z`);
    return `${WEEKDAYS[(d.getUTCDay() + 6) % 7]} ${d.getUTCDate()}`;
  };

  return (
    <>
      <PageHeader title="Calendar" />

      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <Link href={href(shift(-1))} aria-label="Previous month" className="flex size-11 items-center justify-center rounded-full hover:bg-muted">
            <ChevronLeft className="size-5" aria-hidden />
          </Link>
          <h2 className="min-w-32 text-center text-lg font-semibold tracking-tight" aria-live="polite">
            {MONTHS[month - 1]} {year}
          </h2>
          <Link href={href(shift(1))} aria-label="Next month" className="flex size-11 items-center justify-center rounded-full hover:bg-muted">
            <ChevronRight className="size-5" aria-hidden />
          </Link>
        </div>
        <div className="flex rounded-xl bg-muted p-1 text-sm font-medium" role="group" aria-label="View">
          {([["Month", false], ["List", true]] as const).map(([label, isAgenda]) => (
            <Link
              key={label}
              href={href(requested, isAgenda)}
              aria-current={agenda === isAgenda ? "true" : undefined}
              className={cn("flex h-9 items-center rounded-lg px-3", agenda === isAgenda ? "bg-card shadow-sm" : "text-muted-foreground")}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>

      {!agenda && (
        <div className="mb-4 rounded-card bg-card p-3">
          <div className="grid grid-cols-7 text-center text-[11px] font-medium text-muted-foreground">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {gridDays(year, month).map((date) => {
              const inMonth = date.startsWith(requested);
              const dayItems = byDay.get(date) ?? [];
              return (
                <div key={date} className={cn("flex h-14 flex-col items-center gap-1 pt-1.5", !inMonth && "opacity-30")}>
                  <span
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full text-[15px] tabular-nums",
                      date === today && "bg-primary font-semibold text-primary-foreground",
                    )}
                  >
                    {Number(date.slice(8))}
                  </span>
                  <span className="flex gap-0.5" aria-hidden>
                    {dayItems.slice(0, 4).map((item, i) => (
                      <span key={i} className={cn("size-1.5 rounded-full", DOT[item.kind])} />
                    ))}
                  </span>
                  {dayItems.length > 0 && <span className="sr-only">{dayItems.length} entries</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <p className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
          Nothing in {MONTHS[month - 1]}. Approved activities, organizer weeks and deadlines show up here.
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-card bg-card">
          {items.map((item, i) => (
            <li key={i}>
              <Link href={item.href} className="flex min-h-16 items-center gap-3 px-5 py-3 active:bg-muted">
                <span className={cn("size-2.5 shrink-0 rounded-full", DOT[item.kind])} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className={cn("truncate text-[16px] font-medium", item.kind === "cancelled" && "line-through")}>
                    {item.label}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{item.detail}</p>
                </div>
                <div className="text-right text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">{dayLabel(item.date)}</p>
                  {item.time && <p>{item.time}</p>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
