import sharp from "sharp";
import { beforeEach, expect, test } from "vitest";
import { storePhoto } from "@/server/media/store";
import { deliverPending, type PushSender } from "@/server/push/deliver";
import { admin, expectError, sql, type TestUser } from "./helpers";
import { advanceClock, groupOf, setClock, type Loop } from "./loop";

let g: Loop;
let user: TestUser;

// Shaped like real browser keys: 65 and 16 bytes, base64url.
const P256DH = Buffer.alloc(65, 7).toString("base64url");
const AUTH = Buffer.alloc(16, 9).toString("base64url");

type Sent = { endpoint: string; payload: { title: string; body: string; link: string; tag: string } };

/** A stand-in for the push service: records what would be sent; can be told to fail. */
function recorder(fail: Record<string, number> = {}) {
  const sent: Sent[] = [];
  const send: PushSender = async (subscription, payload) => {
    const status = fail[subscription.endpoint];
    if (status) throw Object.assign(new Error("push failed"), { statusCode: status });
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  };
  return { sent, send };
}

const subscribe = (who: TestUser, device: string) =>
  who.client.rpc("save_push_subscription", {
    p_endpoint: `https://fcm.googleapis.com/fcm/send/${who.id}-${device}`,
    p_p256dh: P256DH,
    p_auth: AUTH,
    p_label: device,
  });

const notify = (who: TestUser, kind = "proposal_submitted", key = "n1") => sql`
  select public.notify(${who.id}::uuid, ${g.group}::uuid, ${kind}, 'New idea', 'Go-karting on Saturday', ${"/g/" + g.group + "/week"}, ${key})`;

const pushedAt = async (key = "n1") =>
  (await sql`select pushed_at, push_attempts from public.notifications where user_id = ${user.id} and dedupe_key = ${key}`)[0];

beforeEach(async () => {
  g = await groupOf(3);
  user = g.users[1];
  await setClock("2027-01-10T11:00:00Z"); // Sunday noon in Zurich
});

test("a notification is pushed once to each of the person's devices, with its title, body and link", async () => {
  await subscribe(user, "phone");
  await subscribe(user, "tablet");
  await notify(user);
  const { sent, send } = recorder();
  const result = await deliverPending(send);
  expect(result).toMatchObject({ sent: 1, failed: 0 });
  expect(sent.map((s) => s.endpoint).sort()).toEqual([`https://fcm.googleapis.com/fcm/send/${user.id}-phone`, `https://fcm.googleapis.com/fcm/send/${user.id}-tablet`]);
  expect(sent[0].payload).toEqual({ title: "New idea", body: "Go-karting on Saturday", link: `/g/${g.group}/week`, tag: "n1" });
  expect((await pushedAt()).pushed_at).not.toBeNull();
});

test("running delivery again sends nothing more", async () => {
  await subscribe(user, "phone");
  await notify(user);
  const { sent, send } = recorder();
  await deliverPending(send);
  await deliverPending(send);
  expect(sent).toHaveLength(1);
});

test("two deliveries at once do not send the same notification twice", async () => {
  await subscribe(user, "phone");
  await notify(user);
  const { sent, send } = recorder();
  await Promise.all([deliverPending(send), deliverPending(send)]);
  expect(sent).toHaveLength(1);
});

test("someone without a device gets nothing pushed, and the in-app notification stays", async () => {
  await notify(user);
  const { sent, send } = recorder();
  expect(await deliverPending(send)).toMatchObject({ sent: 0, skipped: 1 });
  expect(sent).toEqual([]);
  expect((await pushedAt()).pushed_at).not.toBeNull(); // settled: it will not be looked at again
  expect((await user.client.from("notifications").select("title")).data).toEqual([{ title: "New idea" }]);
});

test("push switched off, or that kind muted: nothing is sent", async () => {
  await subscribe(user, "phone");
  await user.client.rpc("save_notification_preferences", { p_fields: { push_enabled: false } });
  await notify(user, "proposal_submitted", "off");
  const { sent, send } = recorder();
  await deliverPending(send);
  expect(sent).toEqual([]);

  await user.client.rpc("save_notification_preferences", { p_fields: { push_enabled: true, muted_kinds: ["event_reminder"] } });
  await notify(user, "event_reminder", "muted");
  await notify(user, "proposal_submitted", "loud");
  await deliverPending(send);
  expect(sent.map((s) => s.payload.tag)).toEqual(["loud"]);
});

test("security notices cannot be muted", async () => {
  await subscribe(user, "phone");
  await user.client.rpc("save_notification_preferences", { p_fields: { muted_kinds: ["passkey_added", "proposal_submitted"] } });
  await notify(user, "passkey_added", "security");
  const { sent, send } = recorder();
  await deliverPending(send);
  expect(sent.map((s) => s.payload.tag)).toEqual(["security"]);
});

test("inside quiet hours nothing is sent; after they end it is sent once", async () => {
  await subscribe(user, "phone");
  await user.client.rpc("save_notification_preferences", { p_fields: { quiet_start: "22:00", quiet_end: "07:00", timezone: "Europe/Zurich" } });
  await setClock("2027-01-10T22:30:00Z"); // 23:30 in Zurich
  await notify(user);
  const { sent, send } = recorder();
  expect(await deliverPending(send)).toMatchObject({ sent: 0, held: 1 });
  await deliverPending(send);
  expect(sent).toEqual([]);
  expect((await pushedAt()).push_attempts).toBe(0); // waiting does not use up attempts

  await setClock("2027-01-11T06:05:00Z"); // 07:05
  await deliverPending(send);
  await deliverPending(send);
  expect(sent).toHaveLength(1);
});

test("something held back for more than 12 hours is not pushed late", async () => {
  await subscribe(user, "phone");
  await notify(user);
  await advanceClock(13);
  const { sent, send } = recorder();
  await deliverPending(send);
  expect(sent).toEqual([]);
});

test("a device the push service reports as gone is removed; the person's other device still gets it", async () => {
  await subscribe(user, "old");
  await subscribe(user, "new");
  await notify(user);
  const { sent, send } = recorder({ [`https://fcm.googleapis.com/fcm/send/${user.id}-old`]: 410 });
  expect(await deliverPending(send)).toMatchObject({ sent: 1, removed: 1 });
  expect(sent.map((s) => s.endpoint)).toEqual([`https://fcm.googleapis.com/fcm/send/${user.id}-new`]);
  const { data } = await admin.from("push_subscriptions").select("device_label").eq("user_id", user.id);
  expect(data).toEqual([{ device_label: "new" }]);
});

test("a temporary failure is retried, at most three times", async () => {
  await subscribe(user, "phone");
  await notify(user);
  const { sent, send } = recorder({ [`https://fcm.googleapis.com/fcm/send/${user.id}-phone`]: 503 });
  for (let attempt = 0; attempt < 5; attempt++) {
    await deliverPending(send);
    await advanceClock(0.1); // six minutes: past the claim window
  }
  expect(sent).toEqual([]);
  expect((await pushedAt()).push_attempts).toBe(3);
  expect((await admin.from("push_subscriptions").select("id")).data).toHaveLength(1); // not removed
});

test("people manage only their own devices and settings; invalid values are refused", async () => {
  await subscribe(user, "phone");
  const other = g.users[2];
  expect((await other.client.from("push_subscriptions").select("id")).data).toEqual([]);
  expect((await user.client.from("push_subscriptions").select("device_label")).data).toEqual([{ device_label: "phone" }]);
  expect((await user.client.from("push_subscriptions").select("auth")).error).not.toBeNull(); // key material stays server-side

  await other.client.rpc("delete_push_subscription", { p_endpoint: `https://fcm.googleapis.com/fcm/send/${user.id}-phone` });
  expect((await admin.from("push_subscriptions").select("id")).data).toHaveLength(1);
  await user.client.rpc("delete_push_subscription", { p_endpoint: `https://fcm.googleapis.com/fcm/send/${user.id}-phone` });
  expect((await admin.from("push_subscriptions").select("id")).data).toEqual([]);

  const save = (fields: Record<string, unknown>) => user.client.rpc("save_notification_preferences", { p_fields: fields });
  await expectError(save({ quiet_start: "25:00", quiet_end: "07:00" }), "invalid_input");
  await expectError(save({ timezone: "Europe/Zurihc" }), "invalid_timezone");
  await expectError(save({ muted_kinds: "all" }), "invalid_input");
  await expectError(
    user.client.rpc("save_push_subscription", { p_endpoint: "http://fcm.googleapis.com/x", p_p256dh: P256DH, p_auth: AUTH, p_label: "x" }),
    "invalid_input",
  );
  expect((await other.client.from("notification_preferences").select("*")).data).toEqual([]);
});

test("a device that signs in as someone else moves to that person", async () => {
  const endpoint = "https://web.push.apple.com/shared-phone";
  await user.client.rpc("save_push_subscription", { p_endpoint: endpoint, p_p256dh: P256DH, p_auth: AUTH, p_label: "phone" });
  await g.users[2].client.rpc("save_push_subscription", { p_endpoint: endpoint, p_p256dh: P256DH, p_auth: AUTH, p_label: "phone" });
  const { data } = await admin.from("push_subscriptions").select("user_id").eq("endpoint", endpoint);
  expect(data).toEqual([{ user_id: g.users[2].id }]);
});

test("uploading a photo notifies nobody", async () => {
  const bytes = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#123" } }).jpeg().toBuffer();
  await storePhoto({ groupId: g.group, userId: user.id, bytes });
  expect(await sql`select 1 from public.notifications`).toHaveLength(0);
});

test("clients cannot claim the outbox or read the job configuration", async () => {
  expect((await user.client.rpc("claim_push_batch")).error).not.toBeNull();
  expect((await user.client.from("job_config").select("*")).data ?? []).toEqual([]);
});

// --- Review hardening ----------------------------------------------------------------------

test("only real push services are accepted as a device address", async () => {
  const save = (endpoint: string, p256dh = P256DH, auth = AUTH) =>
    user.client.rpc("save_push_subscription", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_label: "x" });
  for (const endpoint of [
    "https://internal.service.local/admin",
    "https://169.254.169.254/latest/meta-data",
    "https://evil.example/fcm.googleapis.com",
    "https://fcm.googleapis.com.evil.example/x",
    "https://localhost/x",
    "https://fcm.googleapis.com@evil.example/x",
    "https://fcm.googleapis.com:8443/x",
    "https://FCM.googleapis.com.evil.example/x",
  ]) {
    await expectError(save(endpoint), "invalid_input");
  }
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/QGx",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ]) {
    expect((await save(endpoint)).error, endpoint).toBeNull();
  }
  await expectError(save("https://fcm.googleapis.com/fcm/send/short-keys", "tooshort", AUTH), "invalid_input");
  await expectError(save("https://fcm.googleapis.com/fcm/send/short-auth", P256DH, "x"), "invalid_input");
});

test("a person keeps at most ten devices: the oldest makes room for a new one", async () => {
  for (let i = 0; i < 12; i++) await subscribe(user, `device-${String(i).padStart(2, "0")}`);
  const { data } = await admin.from("push_subscriptions").select("device_label").eq("user_id", user.id).order("device_label");
  expect(data).toHaveLength(10);
  expect(data![0].device_label).toBe("device-02");
});

test("a device reported as not found (404) is removed too", async () => {
  await subscribe(user, "phone");
  await notify(user);
  const { send } = recorder({ [`https://fcm.googleapis.com/fcm/send/${user.id}-phone`]: 404 });
  expect(await deliverPending(send)).toMatchObject({ removed: 1 });
  expect((await admin.from("push_subscriptions").select("id")).data).toEqual([]);
});

test("one device gone and one failing for now: the notification is retried for the one that remains", async () => {
  await subscribe(user, "gone");
  await subscribe(user, "flaky");
  await notify(user);
  const failing = recorder({
    [`https://fcm.googleapis.com/fcm/send/${user.id}-gone`]: 410,
    [`https://fcm.googleapis.com/fcm/send/${user.id}-flaky`]: 503,
  });
  expect(await deliverPending(failing.send)).toMatchObject({ sent: 0, failed: 1, removed: 1 });
  await advanceClock(0.1);
  const working = recorder();
  expect(await deliverPending(working.send)).toMatchObject({ sent: 1 });
  expect(working.sent.map((s) => s.endpoint)).toEqual([`https://fcm.googleapis.com/fcm/send/${user.id}-flaky`]);
});

test("many notifications held for people asleep do not block pushes for people who are awake", async () => {
  const sleeper = g.users[2];
  await subscribe(sleeper, "phone");
  await subscribe(user, "phone");
  await sleeper.client.rpc("save_notification_preferences", { p_fields: { quiet_start: "00:00", quiet_end: "23:59", timezone: "Europe/Zurich" } });
  for (let i = 0; i < 120; i++) await notify(sleeper, "proposal_submitted", `sleep-${i}`);
  await notify(user, "proposal_submitted", "awake");

  const { sent, send } = recorder();
  await deliverPending(send);
  await deliverPending(send);
  expect(sent.map((s) => s.payload.tag)).toEqual(["awake"]);
});

test("a notification held through quiet hours for more than 12 hours is dropped, not pushed late", async () => {
  await subscribe(user, "phone");
  await user.client.rpc("save_notification_preferences", { p_fields: { quiet_start: "00:00", quiet_end: "23:59", timezone: "Europe/Zurich" } });
  await notify(user);
  const { sent, send } = recorder();
  expect(await deliverPending(send)).toMatchObject({ held: 1 });
  await advanceClock(13);
  await user.client.rpc("save_notification_preferences", { p_fields: { quiet_start: "", quiet_end: "" } });
  await deliverPending(send);
  expect(sent).toEqual([]);
});

test("a timezone the server cannot interpret does not stop delivery for anyone", async () => {
  await subscribe(user, "phone");
  await subscribe(g.users[2], "phone");
  await sql`
    insert into public.notification_preferences (user_id, quiet_start, quiet_end, timezone)
    values (${user.id}, '22:00', '07:00', 'Not/AZone')
    on conflict (user_id) do update set quiet_start = '22:00', quiet_end = '07:00', timezone = 'Not/AZone'`;
  await notify(user, "proposal_submitted", "odd-zone");
  await notify(g.users[2], "proposal_submitted", "normal");
  const { sent, send } = recorder();
  await deliverPending(send);
  expect(sent.map((s) => s.payload.tag).sort()).toEqual(["normal", "odd-zone"]);
});

test("a sender that throws something unexpected for one notification does not lose the rest", async () => {
  await subscribe(user, "phone");
  await subscribe(g.users[2], "phone");
  await notify(user, "proposal_submitted", "first");
  await notify(g.users[2], "proposal_submitted", "second");
  const delivered: string[] = [];
  let calls = 0;
  await deliverPending(async (_target, payload) => {
    calls += 1;
    if (calls === 1) throw new TypeError("boom");
    delivered.push(JSON.parse(payload).tag);
  });
  expect(delivered).toHaveLength(1);
});

test("the every-minute trigger also fires when only a photo move needs finishing", async () => {
  const [{ wanted: idle }] = await sql`select public.delivery_wanted() as wanted`;
  expect(idle).toBe(false);
  const bytes = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#456" } }).jpeg().toBuffer();
  const id = await storePhoto({ groupId: g.group, userId: user.id, bytes });
  await admin.from("media_assets").update({ hidden: true }).eq("id", id); // row says hidden, files not moved
  const [{ wanted }] = await sql`select public.delivery_wanted() as wanted`;
  expect(wanted).toBe(true);
});

test("a notification that cannot be marked as sent does not stop the others", async () => {
  await subscribe(user, "phone");
  await subscribe(g.users[2], "phone");
  await notify(user, "proposal_submitted", "stuck");
  await notify(g.users[2], "proposal_submitted", "fine");
  await sql`
    create function public.test_fail_settle() returns trigger language plpgsql as $$
    begin
      if new.pushed_at is not null and new.dedupe_key = 'stuck' then raise exception 'boom'; end if;
      return new;
    end $$`;
  await sql`create trigger test_fail_settle before update on public.notifications for each row execute function public.test_fail_settle()`;
  try {
    const { send } = recorder();
    expect(await deliverPending(send)).toMatchObject({ sent: 1, failed: 1 });
  } finally {
    await sql`drop trigger test_fail_settle on public.notifications`;
    await sql`drop function public.test_fail_settle()`;
  }
  const [row] = await sql`select pushed_at from public.notifications where dedupe_key = 'fine'`;
  expect(row.pushed_at).not.toBeNull();
});
