import { Flag } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/types";
import { getGroupContext } from "@/server/data/group";
import { ReportActions } from "./report-actions";

export const metadata: Metadata = { title: "Removal requests" };

export default async function ReportsPage({ params }: PageProps<"/g/[groupId]/group/reports">) {
  const { groupId } = await params;
  const { group, role, members } = await getGroupContext(groupId);
  if (!canManage(role)) notFound();

  // Read as the signed-in admin: requests about hidden photos only appear once this
  // device has the hidden gallery unlocked.
  const supabase = await createClient();
  const { data } = await supabase
    .from("media_reports")
    .select("id, asset_id, reporter_id, reason, created_at, media_assets (path_thumb, hidden, uploader_id)")
    .eq("group_id", group.id)
    .is("resolved_at", null)
    .order("created_at", { ascending: false });

  const rows = (data ?? []).map((row) => ({
    ...row,
    asset: row.media_assets as unknown as { path_thumb: string; hidden: boolean; uploader_id: string | null } | null,
  }));
  const normal = rows.filter((r) => r.asset && !r.asset.hidden).map((r) => r.asset!.path_thumb);
  const signed = normal.length ? await supabase.storage.from("media").createSignedUrls(normal, 600) : { data: [] };
  const thumb = (path: string) => signed.data?.find((s) => s.path === path)?.signedUrl ?? null;
  const name = (id: string | null) => members.find((m) => m.profile.id === id)?.profile.display_name ?? "A former member";

  return (
    <>
      <PageHeader
        title="Removal requests"
        subtitle="Members asked for these photos to be removed. Delete the photo, or keep it and close the request."
        backHref={`/g/${group.id}/group`}
      />
      {rows.length === 0 ? (
        <EmptyState icon={Flag} title="Nothing to review" body="When someone asks for a photo to be removed, it shows up here." />
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const url = row.asset && !row.asset.hidden ? thumb(row.asset.path_thumb) : null;
            return (
              <li key={row.id} className="flex gap-4 rounded-card bg-card p-4">
                <div className="size-20 shrink-0 overflow-hidden rounded-xl bg-muted">
                  {url && (
                    // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived link
                    <img src={url} alt="" className="size-full object-cover" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-medium">&quot;{row.reason}&quot;</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Asked by {name(row.reporter_id)} on {formatDay(new Date(row.created_at), group.timezone)} · photo by{" "}
                    {name(row.asset?.uploader_id ?? null)}
                    {row.asset?.hidden && " · in the hidden gallery"}
                  </p>
                  <ReportActions reportId={row.id} assetId={row.asset_id} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
