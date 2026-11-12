import { PartyPopper } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { categoryLabel } from "@/lib/categories";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getGroupContext } from "@/server/data/group";
import { RecapDeck, type Slide } from "./recap-deck";

export const metadata: Metadata = { title: "Recap" };

type Recap = {
  year: number;
  activities: number;
  organizers: number;
  busiest_month: { month: number; count: number };
  photos: number;
  attendance: { attended: number; excused: number; missed: number; rate: number | null };
  categories: { category: string; count: number }[];
  memorable: { event_id: string; title: string; starts_at: string; attended: number; photos: number }[];
  highlights: { asset_id: string; path_display: string }[];
  awards: { key: string; user_ids: string[]; value: number }[];
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const AWARDS: Record<string, { title: string; detail: (value: number) => string }> = {
  planner: { title: "Adventure Planner", detail: (n) => `organized ${n} ${n === 1 ? "activity" : "activities"}` },
  always_there: { title: "Always There", detail: () => "came to every single one" },
  photographer: { title: "Photographer", detail: (n) => `added ${n} ${n === 1 ? "photo" : "photos"}` },
  idea_machine: { title: "Idea Machine", detail: (n) => `saved ${n} ${n === 1 ? "idea" : "ideas"}` },
};

export default async function RecapPage({ params }: PageProps<"/g/[groupId]/recap/[year]">) {
  const { groupId, year: yearText } = await params;
  const year = Number(yearText);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) notFound();

  const { group, members } = await getGroupContext(groupId);
  const supabase = await createClient();
  const { data } = await supabase.rpc("group_recap", { p_group: group.id, p_year: year });
  const recap = data as Recap | null;
  const back = `/g/${group.id}/memories`;

  if (!recap) {
    return (
      <>
        <PageHeader title={`${year}`} backHref={back} />
        <EmptyState icon={PartyPopper} title={`No recap for ${year}`} body="A recap appears for every year in which the group finished at least one activity." />
      </>
    );
  }

  // Only normal photos reach this point; the links are created as the signed-in member.
  const paths = recap.highlights.map((h) => h.path_display);
  const signed = paths.length ? await supabase.storage.from("media").createSignedUrls(paths, 3600) : { data: [] };
  const photos = paths.map((p) => signed.data?.find((s) => s.path === p)?.signedUrl).filter((u): u is string => !!u);
  const firstName = (id: string) => members.find((m) => m.profile.id === id)?.profile.display_name.split(" ")[0];
  const people = (ids: string[]) => ids.map(firstName).filter((n): n is string => !!n);

  const slides: Slide[] = [
    { kind: "title", heading: `${group.name}`, big: String(year), caption: "A year together" },
    {
      kind: "stat",
      heading: "You did things",
      big: String(recap.activities),
      caption: `${recap.activities === 1 ? "activity" : "activities"} finished, planned by ${recap.organizers} ${recap.organizers === 1 ? "person" : "different people"}`,
    },
    {
      kind: "stat",
      heading: "Busiest month",
      big: MONTHS[recap.busiest_month.month - 1],
      caption: `${recap.busiest_month.count} ${recap.busiest_month.count === 1 ? "activity" : "activities"}`,
    },
  ];
  if (recap.attendance.attended > 0) {
    slides.push({
      kind: "stat",
      heading: "You showed up",
      big: recap.attendance.rate !== null ? `${Math.round(recap.attendance.rate * 100)}%` : String(recap.attendance.attended),
      caption: `${recap.attendance.attended} times someone came${recap.attendance.excused ? `, ${recap.attendance.excused} excused` : ""}`,
    });
  }
  if (recap.categories.length > 0) {
    slides.push({
      kind: "list",
      heading: "What you like doing",
      items: recap.categories.slice(0, 4).map((c) => ({ label: categoryLabel(c.category) ?? c.category, detail: `${c.count}×` })),
    });
  }
  if (recap.memorable.length > 0) {
    slides.push({
      kind: "list",
      heading: "Ones to remember",
      items: recap.memorable.map((m) => ({
        label: m.title,
        detail: `${formatDay(new Date(m.starts_at), group.timezone)} · ${m.attended} came${m.photos ? ` · ${m.photos} photos` : ""}`,
      })),
    });
  }
  if (photos.length > 0) {
    slides.push({ kind: "photos", heading: `${recap.photos} ${recap.photos === 1 ? "photo" : "photos"}`, photos });
  }
  const awards = recap.awards
    .map((award) => ({ ...AWARDS[award.key], names: people(award.user_ids), value: award.value }))
    .filter((award) => award.title && award.names.length > 0);
  if (awards.length > 0) {
    slides.push({
      kind: "list",
      heading: "Hats off",
      items: awards.map((award) => ({ label: award.title, detail: `${award.names.join(", ")} · ${award.detail(award.value)}` })),
    });
  }

  return (
    <RecapDeck
      slides={slides}
      backHref={back}
      share={{
        group: group.name,
        year,
        numbers: [
          { value: String(recap.activities), label: recap.activities === 1 ? "activity" : "activities" },
          { value: String(recap.organizers), label: recap.organizers === 1 ? "organizer" : "organizers" },
          { value: String(recap.photos), label: recap.photos === 1 ? "photo" : "photos" },
          { value: recap.attendance.rate !== null ? `${Math.round(recap.attendance.rate * 100)}%` : "–", label: "showed up" },
        ],
        awards: awards.map((award) => `${award.title}: ${award.names.join(", ")}`),
      }}
    />
  );
}
