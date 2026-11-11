import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { getMe, getMyGroups } from "@/server/data/group";
import { ProfileForm } from "./profile-form";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const [me, groups] = await Promise.all([getMe(), getMyGroups()]);

  return (
    <main className="mx-auto max-w-md px-5 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
      <PageHeader title="Profile" backHref="/" />

      <ProfileForm
        userId={me.id}
        initial={{ displayName: me.display_name, bio: me.bio ?? "" }}
        email={me.email}
        avatarUrl={me.avatarUrl}
      />

      <section className="mt-10" aria-labelledby="groups-heading">
        <h2 id="groups-heading" className="mb-3 px-1 text-lg font-semibold tracking-tight">
          Your groups
        </h2>
        {groups.length === 0 ? (
          <p className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
            You&apos;re not in a group yet.
          </p>
        ) : (
          <ul className="divide-y overflow-hidden rounded-card bg-card">
            {groups.map((group) => (
              <li key={group.id}>
                <Link href={`/g/${group.id}`} className="flex min-h-14 items-center gap-3 px-5 py-3 active:bg-muted">
                  <span className="flex-1 truncate text-[16px] font-medium">{group.name}</span>
                  <span className="text-[15px] text-muted-foreground capitalize">{group.role}</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          href="/groups/new"
          className="mt-3 flex h-12 items-center justify-center rounded-[14px] text-[16px] font-medium text-primary"
        >
          Create a new group
        </Link>
      </section>

      <div className="mt-8">
        <SignOutButton />
      </div>
    </main>
  );
}
