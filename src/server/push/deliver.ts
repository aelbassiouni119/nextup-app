import "server-only";
import { adminClient } from "@/server/admin";
import { MUTABLE_KINDS } from "./kinds";
import { inQuietHours } from "./quiet-hours";

export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } };
/** Sends one push message. Throws an error carrying `statusCode` when the push service refuses. */
export type PushSender = (target: PushTarget, payload: string, options: { TTL: number }) => Promise<unknown>;

export type DeliveryResult = { sent: number; skipped: number; held: number; failed: number; removed: number };

const TTL_SECONDS = 12 * 60 * 60;

type Claimed = { notification_id: string; user_id: string; kind: string; title: string; body: string; link: string; dedupe_key: string };
type Prefs = { user_id: string; push_enabled: boolean; quiet_start: string | null; quiet_end: string | null; timezone: string; muted_kinds: string[] };
type Device = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };

/**
 * Pushes notifications that have not been pushed yet.
 *
 * Each notification ends in one of these ways:
 *   sent     at least one of the person's devices accepted it; never offered again
 *   skipped  nothing to send (no device, push off, that kind muted); never offered again
 *   held     the person is in their quiet hours; offered again later, attempt not counted
 *   failed   every device failed for a passing reason; offered again, three times at most
 * A device the push service reports as gone (404/410) is removed.
 */
export async function deliverPending(send: PushSender): Promise<DeliveryResult> {
  const admin = adminClient();
  const result: DeliveryResult = { sent: 0, skipped: 0, held: 0, failed: 0, removed: 0 };

  const { data: claimed, error } = await admin.rpc("claim_push_batch", { p_limit: 100 });
  if (error) throw error;
  const rows = (claimed ?? []) as Claimed[];
  if (rows.length === 0) return result;

  const userIds = [...new Set(rows.map((row) => row.user_id))];
  const [{ data: prefRows }, { data: deviceRows }, { data: nowText }] = await Promise.all([
    admin.from("notification_preferences").select("user_id, push_enabled, quiet_start, quiet_end, timezone, muted_kinds").in("user_id", userIds),
    admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", userIds),
    admin.rpc("app_now"),
  ]);
  const prefs = new Map((prefRows ?? []).map((p) => [p.user_id, p as Prefs]));
  const devices = (deviceRows ?? []) as Device[];
  const now = nowText ? new Date(nowText) : new Date();
  const gone = new Set<string>();

  const settle = (id: string) => admin.from("notifications").update({ pushed_at: now.toISOString() }).eq("id", id);

  for (const row of rows) {
    const pref = prefs.get(row.user_id);
    const targets = devices.filter((d) => d.user_id === row.user_id && !gone.has(d.id));
    const muted = MUTABLE_KINDS.has(row.kind) && (pref?.muted_kinds ?? []).includes(row.kind);

    if (targets.length === 0 || pref?.push_enabled === false || muted) {
      await settle(row.notification_id);
      result.skipped += 1;
      continue;
    }

    if (pref && inQuietHours(now, { quietStart: pref.quiet_start, quietEnd: pref.quiet_end, timezone: pref.timezone })) {
      // Give the row back untouched: waiting for the morning is not a failed attempt.
      await admin.rpc("release_push_claim", { p_notification: row.notification_id });
      result.held += 1;
      continue;
    }

    // Title, body and link are exactly what the in-app list shows. Nothing else is sent.
    const payload = JSON.stringify({ title: row.title, body: row.body, link: row.link, tag: row.dedupe_key });
    let delivered = false;
    for (const device of targets) {
      try {
        await send({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, { TTL: TTL_SECONDS });
        delivered = true;
        await admin.from("push_subscriptions").update({ last_success_at: now.toISOString() }).eq("id", device.id);
      } catch (failure) {
        const status = (failure as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // The browser has dropped this subscription for good.
          await admin.from("push_subscriptions").delete().eq("id", device.id);
          gone.add(device.id);
          result.removed += 1;
        }
      }
    }

    if (delivered) {
      await settle(row.notification_id);
      result.sent += 1;
    } else if (targets.every((d) => gone.has(d.id))) {
      await settle(row.notification_id); // no device left to try
      result.skipped += 1;
    } else {
      result.failed += 1; // stays claimed; offered again after the claim window, up to three times
    }
  }

  return result;
}
