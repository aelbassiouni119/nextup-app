import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { GroupSwitcher } from "@/components/group-switcher";
import { TabBar } from "@/components/tab-bar";
import { getGroupContext } from "@/server/data/group";

export default async function GroupLayout({ children, params }: LayoutProps<"/g/[groupId]">) {
  const { groupId } = await params;
  const { me, group, groups } = await getGroupContext(groupId);

  return (
    <div className="min-h-dvh min-[900px]:pl-56">
      <header className="sticky top-0 z-30 bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-5">
          <GroupSwitcher
            current={{ id: group.id, name: group.name }}
            groups={groups.map((g) => ({ id: g.id, name: g.name }))}
          />
          <Link
            href="/profile"
            aria-label="Your profile"
            className="flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Avatar name={me.display_name} id={me.id} url={me.avatarUrl} size={34} />
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-5 pt-2 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] min-[900px]:pb-10">
        {children}
      </main>

      <TabBar groupId={group.id} />
    </div>
  );
}
