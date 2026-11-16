import { ChevronRight, Images, Lock, PartyPopper, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { formatDay, zonedParts } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { getGroupContext } from "@/server/data/group";
import { listMemories } from "@/server/data/media";

export const metadata: Metadata = { title: "Memories" };

export default async function MemoriesPage({ params, searchParams }: PageProps<"/g/[groupId]/memories">) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { group, members } = await getGroupContext(groupId);
  const base = `/g/${group.id}/memories`;
  const supabase = await createClient();
  const thisYear = Number(zonedParts(new Date(), group.timezone).date.slice(0, 4));
  const [all, { data: recapYears }] = await Promise.all([
    listMemories(group.id),
    supabase.rpc("recap_years", { p_group: group.id }),
  ]);

  const yearOf = (iso: string) => zonedParts(new Date(iso), group.timezone).date.slice(0, 4);
  const years = [...new Set(all.map((m) => yearOf(m.startsAt)))];
  const year = typeof query.year === "string" && years.includes(query.year) ? query.year : null;
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  const needle = search.toLowerCase();
  const memories = all.filter(
    (m) =>
      (!year || yearOf(m.startsAt) === year) &&
      (!needle || [m.title, m.location ?? "", m.description ?? ""].some((text) => text.toLowerCase().includes(needle))),
  );
  const name = (id: string | null) => members.find((m) => m.profile.id === id)?.profile.display_name ?? "A former member";
  const link = (y: string | null) => {
    const p = new URLSearchParams();
    if (y) p.set("year", y);
    if (search) p.set("q", search);
    const text = p.toString();
    return text ? `${base}?${text}` : base;
  };

  return (
    <>
      <PageHeader title="Memories" />

      <ul className="mb-6 divide-y overflow-hidden rounded-card bg-card">
        <li>
          <Link href={`${base}/photos`} className="flex min-h-14 items-center gap-3 px-5 py-3 active:bg-muted">
            <Images className="size-5 text-muted-foreground" aria-hidden />
            <span className="flex-1 text-[16px] font-medium">All photos</span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </Link>
        </li>
        {((recapYears ?? []) as number[]).map((recapYear) => (
          <li key={recapYear}>
            <Link href={`/g/${group.id}/recap/${recapYear}`} className="flex min-h-14 items-center gap-3 px-5 py-3 active:bg-muted">
              <PartyPopper className="size-5 text-muted-foreground" aria-hidden />
              <span className="flex-1 text-[16px] font-medium">
                {/* The running year's recap is not finished yet. */}
                {recapYear === thisYear ? `${recapYear} so far` : `Your ${recapYear} recap`}
              </span>
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
        <li>
          <Link href={`${base}/hidden`} className="flex min-h-14 items-center gap-3 px-5 py-3 active:bg-muted">
            <Lock className="size-5 text-muted-foreground" aria-hidden />
            <span className="flex-1 text-[16px] font-medium">Hidden gallery</span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      </ul>

      {all.length === 0 ? (
        <EmptyState
          icon={Images}
          title="No memories yet"
          body="Every activity you finish together appears here with its photos."
        />
      ) : (
        <>
          <form action={base} className="relative mb-3" role="search">
            {year && <input type="hidden" name="year" value={year} />}
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              name="q"
              defaultValue={search}
              placeholder="Search activities"
              aria-label="Search activities"
              className="h-12 w-full rounded-[14px] border border-input bg-card pr-3.5 pl-11 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
            />
          </form>

          {years.length > 1 && (
            <nav aria-label="Filter by year" className="mb-4 flex gap-2 overflow-x-auto pb-1">
              {[null, ...years].map((y) => (
                <Link
                  key={y ?? "all"}
                  href={link(y)}
                  aria-current={year === y ? "true" : undefined}
                  className={cn(
                    "flex h-10 shrink-0 items-center rounded-full px-4 text-[15px] font-medium",
                    year === y ? "bg-foreground text-background" : "bg-card text-foreground",
                  )}
                >
                  {y ?? "All"}
                </Link>
              ))}
            </nav>
          )}

          {memories.length === 0 ? (
            <p className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
              Nothing matches. <Link href={base} className="font-medium text-primary">Show everything</Link>
            </p>
          ) : (
            <ol className="space-y-4">
              {memories.map((memory) => (
                <li key={memory.eventId}>
                  <Link href={`${base}/${memory.eventId}`} className="block overflow-hidden rounded-card bg-card active:opacity-90">
                    <div className="aspect-[16/10] bg-muted">
                      {memory.coverUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived link
                        <img src={memory.coverUrl} alt="" className="size-full object-cover" loading="lazy" />
                      ) : (
                        <div className="flex size-full items-center justify-center text-muted-foreground">
                          <Images className="size-8" aria-hidden />
                        </div>
                      )}
                    </div>
                    <div className="p-5">
                      <p className="text-sm font-medium text-muted-foreground">
                        {formatDay(new Date(memory.startsAt), group.timezone)}
                        {memory.location && ` · ${memory.location}`}
                      </p>
                      <h2 className="mt-1 text-xl font-semibold tracking-tight">{memory.title}</h2>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Organized by {name(memory.organizerId)} · {memory.attended} came ·{" "}
                        {memory.photoCount} {memory.photoCount === 1 ? "photo" : "photos"}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </>
  );
}
