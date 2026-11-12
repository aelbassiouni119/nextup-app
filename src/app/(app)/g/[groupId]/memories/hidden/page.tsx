import { Images } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { PhotoGallery } from "@/components/media/photo-gallery";
import { PageHeader } from "@/components/page-header";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { listAttachableEvents, listPhotos } from "@/server/data/media";
import { getCaller, touchSession } from "@/server/vault/webauthn";
import { VaultGate } from "./vault-gate";
import { VaultSession } from "./vault-session";

export const metadata: Metadata = { title: "Hidden gallery" };

export default async function HiddenGalleryPage({ params }: PageProps<"/g/[groupId]/memories/hidden">) {
  const { groupId } = await params;
  const { me, group, role, members } = await getGroupContext(groupId);
  const back = `/g/${group.id}/memories`;

  // Opening the page counts as using the gallery: a live session slides, a missing one stays missing.
  const caller = await getCaller();
  const unlockedUntil = caller ? await touchSession(caller, group.id) : null;

  if (!unlockedUntil) {
    // Locked: nothing about the contents is rendered. No counts, no thumbnails, no titles.
    return (
      <>
        <PageHeader title="Hidden gallery" backHref={back} />
        <VaultGate groupId={group.id} />
      </>
    );
  }

  const [photos, events] = await Promise.all([
    listPhotos({
      groupId: group.id,
      timezone: group.timezone,
      members,
      me: { id: me.id, canModerate: canManage(role) },
      hidden: true,
    }),
    listAttachableEvents(group.id, group.timezone),
  ]);

  return (
    <>
      <PageHeader
        title="Hidden gallery"
        subtitle="Shared by the whole group. Each person unlocks it on their own device."
        backHref={back}
      />
      <VaultSession groupId={group.id}>
        {photos.length === 0 ? (
          <EmptyState
            icon={Images}
            title="Nothing hidden yet"
            body="Open a photo in the normal gallery and choose “Move to hidden”."
          />
        ) : (
          <PhotoGallery photos={photos} events={events} />
        )}
        <p className="mt-6 px-1 text-sm text-muted-foreground">
          Copies that were already downloaded or shared elsewhere can&apos;t be protected afterwards.
        </p>
      </VaultSession>
    </>
  );
}
