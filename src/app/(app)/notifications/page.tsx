import { BellOff } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { formatCountdown } from "@/lib/format";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";
import { getMe, getMyGroups } from "@/server/data/group";
import { getNow } from "@/server/data/loop";
import { MarkAllRead } from "./mark-all-read";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const [me, groups, now] = await Promise.all([getMe(), getMyGroups(), getNow()]);
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, group_id, title, body, link, created_at, read_at")
    .eq("user_id", me.id)
    .order("created_at", { ascending: false })
    .limit(100);
  const rows = data ?? [];
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name;
  const unread = rows.filter((n) => !n.read_at).length;

  return (
    <main className="mx-auto max-w-2xl px-5 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
      <PageHeader title="Notifications" backHref="/" />
      {unread > 0 && <MarkAllRead />}

      {rows.length === 0 ? (
        <EmptyState
          icon={BellOff}
          title="Nothing yet"
          body="You'll hear about new ideas, votes, results and reminders here."
        />
      ) : (
        <ul className="divide-y overflow-hidden rounded-card bg-card">
          {rows.map((n) => {
            const age = formatCountdown(now, new Date(n.created_at));
            return (
              <li key={n.id}>
                <Link href={safeNext(n.link)} className="flex gap-3 px-5 py-4 active:bg-muted">
                  <span
                    className={`mt-2 size-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-primary"}`}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[16px] font-medium">
                      {!n.read_at && <span className="sr-only">Unread: </span>}
                      {n.title}
                    </p>
                    {n.body && <p className="text-[15px] text-muted-foreground">{n.body}</p>}
                    <p className="mt-1 text-sm text-muted-foreground">
                      {groupName(n.group_id) ?? "A group"} · {age === "now" ? "just now" : `${age} ago`}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
