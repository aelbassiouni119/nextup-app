import type { Metadata } from "next";
import { PushSettings } from "@/components/push/push-settings";
import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { getMe, getMyGroups } from "@/server/data/group";
import { KIND_GROUPS } from "@/server/push/kinds";

export const metadata: Metadata = { title: "Notification settings" };

export default async function NotificationSettingsPage() {
  const [me, groups] = await Promise.all([getMe(), getMyGroups()]);
  const supabase = await createClient();
  const [{ data: prefs }, { count }] = await Promise.all([
    supabase.from("notification_preferences").select("push_enabled, quiet_start, quiet_end, timezone, muted_kinds").eq("user_id", me.id).maybeSingle(),
    supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", me.id),
  ]);

  return (
    <main className="mx-auto max-w-md px-5 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
      <PageHeader title="Notifications" subtitle="Push to your phone is optional. The list in the app is always complete." backHref="/profile" />
      <PushSettings
        vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null}
        groups={KIND_GROUPS}
        deviceCount={count ?? 0}
        initial={{
          pushEnabled: prefs?.push_enabled ?? true,
          quietStart: prefs?.quiet_start?.slice(0, 5) ?? "",
          quietEnd: prefs?.quiet_end?.slice(0, 5) ?? "",
          timezone: prefs?.timezone ?? groups[0]?.timezone ?? "Europe/Zurich",
          mutedKinds: prefs?.muted_kinds ?? [],
        }}
      />
    </main>
  );
}
