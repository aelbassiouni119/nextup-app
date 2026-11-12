import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { isPushService } from "@/server/push/deliver";
import { vapidSender } from "@/server/push/vapid";

/** Sends "Notifications are working" to the signed-in person's own devices, right now. */
export async function POST() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const send = vapidSender();
  if (!send) return NextResponse.json({ error: "push_not_configured" }, { status: 503 });

  const admin = adminClient();
  const { data: allowed } = await admin.rpc("check_rate_limit", { p_key: `push-test:${user.id}`, p_max: 5, p_window_seconds: 600 });
  if (allowed !== true) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const { data: devices } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", user.id);
  if (!devices?.length) return NextResponse.json({ error: "no_device" }, { status: 409 });

  const payload = JSON.stringify({ title: "Notifications are working", body: "This is what Next Up will send you.", link: "/", tag: "test" });
  let delivered = 0;
  for (const device of devices) {
    if (!isPushService(device.endpoint)) continue;
    try {
      await send({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, { TTL: 60 });
      delivered += 1;
    } catch (failure) {
      const status = (failure as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await admin.from("push_subscriptions").delete().eq("id", device.id);
    }
  }
  return delivered > 0 ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "push_failed" }, { status: 502 });
}
