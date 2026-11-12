import { Images } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { ActivityDetails } from "@/components/loop/details";
import { PhotoGallery } from "@/components/media/photo-gallery";
import { Uploader } from "@/components/media/uploader";
import { PageHeader } from "@/components/page-header";
import { canManage, type Member } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { getEvent } from "@/server/data/loop";
import { listAttachableEvents, listPhotos } from "@/server/data/media";

export const metadata: Metadata = { title: "Memory" };

export default async function MemoryPage({ params }: PageProps<"/g/[groupId]/memories/[eventId]">) {
  const { groupId, eventId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const data = await getEvent(group.id, eventId, me.id);
  if (!data || data.event.status === "cancelled") notFound();

  const { event, attendees } = data;
  const [photos, events] = await Promise.all([
    listPhotos({
      groupId: group.id,
      timezone: group.timezone,
      members,
      me: { id: me.id, canModerate: canManage(role) },
      hidden: false,
      eventId: event.id,
    }),
    listAttachableEvents(group.id, group.timezone),
  ]);
  const came = attendees
    .filter((a) => a.status === "attended")
    .map((a) => members.find((m) => m.profile.id === a.user_id))
    .filter((m): m is Member => !!m);
  const organizer = members.find((m) => m.profile.id === event.organizer_id)?.profile.display_name ?? "a former member";

  return (
    <>
      <PageHeader title={event.title} subtitle={`Organized by ${organizer}`} backHref={`/g/${group.id}/memories`} />

      <section className="mb-4 rounded-card bg-card p-5">
        <ActivityDetails activity={event} timezone={group.timezone} />
      </section>

      {came.length > 0 && (
        <section className="mb-4 rounded-card bg-card p-5" aria-labelledby="came-heading">
          <h2 id="came-heading" className="mb-3 text-lg font-semibold tracking-tight">
            Who came · {came.length}
          </h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            {came.map((m) => (
              <li key={m.profile.id} className="flex items-center gap-2 text-[15px]">
                <Avatar name={m.profile.display_name} id={m.profile.id} url={m.avatarUrl} size={28} />
                {m.profile.display_name}
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 className="mt-8 mb-3 px-1 text-lg font-semibold tracking-tight">
        Photos{photos.length > 0 && ` · ${photos.length}`}
      </h2>
      <div className="mb-4">
        <Uploader groupId={group.id} eventId={event.id} />
      </div>
      {photos.length === 0 ? (
        <EmptyState icon={Images} title="No photos of this one yet" body="Add yours. Everyone in the group can." />
      ) : (
        <PhotoGallery photos={photos} events={events} />
      )}
    </>
  );
}
