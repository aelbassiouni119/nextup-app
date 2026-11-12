import { ListChecks } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getGroupContext } from "@/server/data/group";

export const metadata: Metadata = { title: "My attendance" };

const LABEL: Record<string, string> = {
  attended: "Came",
  excused: "Excused",
  missed: "Missed",
  not_verified: "Not verified",
  expected: "Expected",
};

export default async function AttendancePage({ params }: PageProps<"/g/[groupId]/group/attendance">) {
  const { groupId } = await params;
  const { group } = await getGroupContext(groupId);
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_attendance", { p_group: group.id });
  const rows = (data ?? []) as { event_id: string; title: string; starts_at: string; status: string; method: string | null }[];

  return (
    <>
      <PageHeader title="My attendance" subtitle={`Your record in ${group.name}`} backHref={`/g/${group.id}/group`} />
      {rows.length === 0 ? (
        <EmptyState icon={ListChecks} title="No finished activities yet" body="After each activity, your attendance shows up here." />
      ) : (
        <ul className="divide-y overflow-hidden rounded-card bg-card">
          {rows.map((row) => (
            <li key={row.event_id}>
              <Link href={`/g/${group.id}/memories/${row.event_id}`} className="flex min-h-16 items-center justify-between gap-3 px-5 py-3 active:bg-muted">
                <div className="min-w-0">
                  <p className="truncate text-[16px] font-medium">{row.title}</p>
                  <p className="text-sm text-muted-foreground">{formatDay(new Date(row.starts_at), group.timezone)}</p>
                </div>
                <span className={`shrink-0 text-[15px] font-medium ${row.status === "attended" ? "text-success" : row.status === "missed" ? "text-destructive" : "text-muted-foreground"}`}>
                  {LABEL[row.status] ?? row.status}
                  {row.method === "qr" && <span className="font-normal text-muted-foreground"> · code</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
