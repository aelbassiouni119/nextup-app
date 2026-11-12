import { Images } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { PhotoGallery } from "@/components/media/photo-gallery";
import { Uploader } from "@/components/media/uploader";
import { PageHeader } from "@/components/page-header";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { listAttachableEvents, listPhotos } from "@/server/data/media";

export const metadata: Metadata = { title: "All photos" };

export default async function AllPhotosPage({ params }: PageProps<"/g/[groupId]/memories/photos">) {
  const { groupId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const [photos, events] = await Promise.all([
    listPhotos({
      groupId: group.id,
      timezone: group.timezone,
      members,
      me: { id: me.id, canModerate: canManage(role) },
      hidden: false,
    }),
    listAttachableEvents(group.id, group.timezone),
  ]);

  return (
    <>
      <PageHeader
        title="All photos"
        subtitle={`${photos.length} ${photos.length === 1 ? "photo" : "photos"} in ${group.name}`}
        backHref={`/g/${group.id}/memories`}
      />
      <div className="mb-4">
        <Uploader groupId={group.id} />
      </div>
      {photos.length === 0 ? (
        <EmptyState icon={Images} title="No photos yet" body="Add the first ones. Everyone in the group can see and add photos." />
      ) : (
        <PhotoGallery photos={photos} events={events} />
      )}
    </>
  );
}
