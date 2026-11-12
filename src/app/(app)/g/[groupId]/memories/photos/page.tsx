import { Images } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { PhotoGallery } from "@/components/media/photo-gallery";
import { Uploader } from "@/components/media/uploader";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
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

  // Rendered as a link only if it really is an https link to iCloud (the database checks too).
  const album = group.shared_album_url && /^https:\/\/(www\.|share\.)?icloud\.com\//.test(group.shared_album_url) ? group.shared_album_url : null;

  return (
    <>
      <PageHeader
        title="All photos"
        subtitle={`${photos.length} ${photos.length === 1 ? "photo" : "photos"} in ${group.name}`}
        backHref={`/g/${group.id}/memories`}
      />
      <div className="mb-4 space-y-3">
        <Uploader groupId={group.id} />
        {album && (
          <a
            href={album}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "lg", className: "h-12 w-full text-base" })}
          >
            Open Apple Shared Album
          </a>
        )}
      </div>
      {photos.length === 0 ? (
        <EmptyState icon={Images} title="No photos yet" body="Add the first ones. Everyone in the group can see and add photos." />
      ) : (
        <PhotoGallery photos={photos} events={events} />
      )}
    </>
  );
}
