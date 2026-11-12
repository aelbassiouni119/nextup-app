import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { formatDay, formatWhen } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getMe, getMyGroups } from "@/server/data/group";
import { AccountControls } from "./account-controls";
import { Passkeys } from "./passkeys";
import { ProfileForm } from "./profile-form";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const [me, groups] = await Promise.all([getMe(), getMyGroups()]);

  const supabase = await createClient();
  const [{ data: credentials }, { data: enrolments }] = await Promise.all([
    supabase.from("vault_credentials").select("id, device_name, created_at, last_used_at").order("created_at"),
    supabase.from("vault_enrolments").select("id, status, available_at").in("status", ["pending", "approved"]).order("created_at", { ascending: false }).limit(1),
  ]);
  const zone = groups[0]?.timezone ?? "Europe/Zurich";
  const passkeys = (credentials ?? []).map((c) => ({
    id: c.id as string,
    deviceName: (c.device_name as string | null) ?? "A device",
    added: formatDay(new Date(c.created_at), zone),
    lastUsed: c.last_used_at ? formatDay(new Date(c.last_used_at), zone) : null,
  }));
  const pendingDevice = enrolments?.[0]
    ? { id: enrolments[0].id as string, status: enrolments[0].status as string, availableLabel: `on ${formatWhen(new Date(enrolments[0].available_at), zone)}` }
    : null;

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

      <Link
        href="/profile/notifications"
        className="mt-10 flex min-h-14 items-center justify-between rounded-card bg-card px-5 py-3 text-[16px] font-medium active:bg-muted"
      >
        Notification settings
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>

      <Passkeys passkeys={passkeys} pending={pendingDevice} />

      <AccountControls email={me.email} />

      <div className="mt-8">
        <SignOutButton />
      </div>
    </main>
  );
}
