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

  const giveBack = (id: string, holdMinutes = 0) =>
    admin.rpc("release_push_claim", { p_notification: id, p_hold_minutes: holdMinutes });

  const userIds = [...new Set(rows.map((row) => row.user_id))];
  const [prefQuery, deviceQuery, nowQuery] = await Promise.all([
    admin.from("notification_preferences").select("user_id, push_enabled, quiet_start, quiet_end, timezone, muted_kinds").in("user_id", userIds),
    admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", userIds),
    admin.rpc("app_now"),
  ]);
  if (prefQuery.error || deviceQuery.error) {
    // Without settings or devices nothing can be decided safely: sending anyway would ignore
    // quiet hours and mutes, and "no devices" would wrongly write the notifications off.
    await Promise.all(rows.map((row) => giveBack(row.notification_id)));
    throw prefQuery.error ?? deviceQuery.error;
  }
  const prefs = new Map((prefQuery.data ?? []).map((p) => [p.user_id, p as Prefs]));
  const devices = (deviceQuery.data ?? []) as Device[];
  const now = nowQuery.data ? new Date(nowQuery.data) : new Date();
  const gone = new Set<string>();

  const settle = async (id: string) => {
    const { error: failed } = await admin.from("notifications").update({ pushed_at: now.toISOString() }).eq("id", id);
    if (failed) throw failed;
  };

  for (const row of rows) {
    try {
      const pref = prefs.get(row.user_id);
      const targets = devices.filter((d) => d.user_id === row.user_id && !gone.has(d.id));
      const muted = MUTABLE_KINDS.has(row.kind) && (pref?.muted_kinds ?? []).includes(row.kind);

      if (targets.length === 0 || pref?.push_enabled === false || muted) {
        await settle(row.notification_id);
        result.skipped += 1;
        continue;
      }

      if (pref && isQuiet(now, pref)) {
        // Set aside for a while: waiting for the morning is not a failed attempt, and held
        // notifications must not take up the batch that others are waiting in.
        await giveBack(row.notification_id, HOLD_MINUTES);
        result.held += 1;
        continue;
      }

      // Title, body and link are exactly what the in-app list shows. Nothing else is sent.
      const payload = JSON.stringify({ title: row.title, body: row.body, link: row.link, tag: row.dedupe_key });
      let delivered = false;
      for (const device of targets) {
        // Checked again here, although the database already refuses other addresses.
        if (!isPushService(device.endpoint)) continue;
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
    } catch (problem) {
      // One notification going wrong must not cost the others their turn.
      console.error("push delivery failed for", row.notification_id, problem);
      result.failed += 1;
    }
  }

  return result;
}

const HOLD_MINUTES = 15;

/** Quiet hours, treating a timezone this server cannot interpret as "no quiet hours". */
function isQuiet(now: Date, pref: Prefs): boolean {
  try {
    return inQuietHours(now, { quietStart: pref.quiet_start, quietEnd: pref.quiet_end, timezone: pref.timezone });
  } catch {
    return false;
  }
}

const PUSH_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;

/** Whether an address belongs to one of the browsers' push services. */
export function isPushService(endpoint: string): boolean {
  return PUSH_HOSTS.test(endpoint);
}
