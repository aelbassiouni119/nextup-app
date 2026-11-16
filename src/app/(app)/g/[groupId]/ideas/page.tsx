import { Lightbulb } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { categoryLabel } from "@/lib/categories";
import { formatMoney, linkLabel } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { getGroupContext } from "@/server/data/group";
import { getWeek } from "@/server/data/loop";
import { IdeaActions } from "./idea-actions";
import { IdeaForm } from "./idea-form";

export const metadata: Metadata = { title: "Ideas" };

type Idea = {
  id: string;
  author_id: string | null;
  title: string;
  description: string | null;
  link: string | null;
  location: string | null;
  cost_per_person: number | null;
  currency: string | null;
  category: string | null;
  created_at: string;
};

const FILTERS = [
  { key: "all", label: "All" },
  { key: "favorites", label: "My favorites" },
  { key: "mine", label: "Mine" },
] as const;

export default async function IdeasPage({ params, searchParams }: PageProps<"/g/[groupId]/ideas">) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { me, group, role, members } = await getGroupContext(groupId);
  const show = FILTERS.find((f) => f.key === query.show)?.key ?? "all";
  const base = `/g/${group.id}/ideas`;

  const supabase = await createClient();
  const [{ data: ideaRows }, { data: favoriteRows }, week] = await Promise.all([
    supabase
      .from("activity_ideas")
      .select("id, author_id, title, description, link, location, cost_per_person, currency, category, created_at")
      .eq("group_id", group.id)
      .order("created_at", { ascending: false }),
    supabase.from("idea_favorites").select("idea_id, user_id"),
    getWeek(group.id, me.id),
  ]);

  const favorites = favoriteRows ?? [];
  const likes = (id: string) => favorites.filter((f) => f.idea_id === id).length;
  const liked = (id: string) => favorites.some((f) => f.idea_id === id && f.user_id === me.id);
  const ideas = ((ideaRows ?? []) as Idea[])
    .filter((idea) => (show === "favorites" ? liked(idea.id) : show === "mine" ? idea.author_id === me.id : true))
    // Most liked first, then newest.
    .sort((a, b) => likes(b.id) - likes(a.id) || b.created_at.localeCompare(a.created_at));

  const name = (id: string | null) => members.find((m) => m.profile.id === id)?.profile.display_name ?? "A former member";
  // This week's organizer can turn an idea straight into their proposal.
  const usableRound = week.round && week.round.organizer_id === me.id && week.round.status === "awaiting_proposal" ? week.round.id : null;
  const safeLink = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

  return (
    <>
      <PageHeader title="Ideas" subtitle="Things to do someday. Whoever organizes next can pick one." />

      <div className="mb-4">
        <IdeaForm groupId={group.id} currency={group.currency} />
      </div>

      <nav aria-label="Show" className="mb-4 flex gap-2">
        {FILTERS.map((filter) => (
          <Link
            key={filter.key}
            href={filter.key === "all" ? base : `${base}?show=${filter.key}`}
            aria-current={show === filter.key ? "true" : undefined}
            className={cn(
              "flex h-10 items-center rounded-full px-4 text-[15px] font-medium",
              show === filter.key ? "bg-foreground text-background" : "bg-card text-foreground",
            )}
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      {ideas.length === 0 ? (
        <EmptyState
          icon={Lightbulb}
          title={show === "all" ? "No ideas saved yet" : "Nothing here yet"}
          body={
            show === "all"
              ? "Save an activity you'd like to try. The next organizer can use it for their week."
              : "Ideas you favorite or add show up here."
          }
        />
      ) : (
        <ul className="space-y-3">
          {ideas.map((idea) => {
            const link = safeLink(idea.link);
            const facts = [
              categoryLabel(idea.category),
              idea.location,
              idea.cost_per_person !== null ? `${formatMoney(Number(idea.cost_per_person), idea.currency ?? group.currency)} each` : null,
            ].filter(Boolean);
            return (
              <li key={idea.id} className="rounded-card bg-card p-5">
                <h2 className="text-lg font-semibold tracking-tight">{idea.title}</h2>
                {facts.length > 0 && <p className="mt-0.5 text-sm text-muted-foreground">{facts.join(" · ")}</p>}
                {idea.description && <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-line">{idea.description}</p>}
                {link && (
                  <a href={link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-[15px] font-medium break-all text-primary">
                    {linkLabel(link)}
                  </a>
                )}
                <p className="mt-2 text-sm text-muted-foreground">Added by {name(idea.author_id)}</p>
                <IdeaActions
                  groupId={group.id}
                  currency={group.currency}
                  idea={{
                    id: idea.id,
                    title: idea.title,
                    description: idea.description ?? "",
                    link: idea.link ?? "",
                    location: idea.location ?? "",
                    cost: idea.cost_per_person !== null ? String(idea.cost_per_person) : "",
                    currency: idea.currency ?? group.currency,
                    category: idea.category ?? "",
                  }}
                  likes={likes(idea.id)}
                  liked={liked(idea.id)}
                  canEdit={idea.author_id === me.id || canManage(role)}
                  usableRound={usableRound}
                />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
