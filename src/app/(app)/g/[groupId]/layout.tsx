import { Bell } from "lucide-react";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { GroupSwitcher } from "@/components/group-switcher";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { TabBar } from "@/components/tab-bar";
import { createClient } from "@/lib/supabase/server";
import { getGroupContext } from "@/server/data/group";

export default async function GroupLayout({ children, params }: LayoutProps<"/g/[groupId]">) {
  const { groupId } = await params;
  const { me, group, groups } = await getGroupContext(groupId);

  const supabase = await createClient();
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", me.id)
    .is("read_at", null);
  const unread = count ?? 0;

  return (
    <div className="min-h-dvh min-[900px]:pl-56">
      <header className="sticky top-0 z-30 border-b bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Logo />
            <GroupSwitcher
            current={{ id: group.id, name: group.name }}
            groups={groups.map((g) => ({ id: g.id, name: g.name }))}
            />
          </div>
          <div className="flex shrink-0 items-center">
            <ThemeToggle />
            <Link
              href="/notifications"
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
              className="relative flex size-10 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Bell className="size-[22px]" aria-hidden />
              {unread > 0 && (
                <span
                  data-testid="unread-count"
                  className="absolute top-1 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground"
                  aria-hidden
                >
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </Link>
          <Link
            href="/profile"
            aria-label="Your profile"
            className="flex size-10 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Avatar name={me.display_name} id={me.id} url={me.avatarUrl} size={32} />
          </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-5 pt-5 pb-[calc(env(safe-area-inset-bottom)+6.5rem)] min-[900px]:pb-10">
        {children}
      </main>

      <TabBar groupId={group.id} />
    </div>
  );
}
