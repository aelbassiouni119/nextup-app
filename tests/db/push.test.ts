import sharp from "sharp";
import { beforeEach, expect, test } from "vitest";
import { storePhoto } from "@/server/media/store";
import { deliverPending, type PushSender } from "@/server/push/deliver";
import { admin, expectError, sql, type TestUser } from "./helpers";
import { advanceClock, groupOf, setClock, type Loop } from "./loop";

let g: Loop;
let user: TestUser;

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
    p_endpoint: `https://push.example/${who.id}/${device}`,
    p_p256dh: "BKey-" + device,
    p_auth: "auth-" + device,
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
  expect(sent.map((s) => s.endpoint).sort()).toEqual([`https://push.example/${user.id}/phone`, `https://push.example/${user.id}/tablet`]);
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
  const { sent, send } = recorder({ [`https://push.example/${user.id}/old`]: 410 });
  expect(await deliverPending(send)).toMatchObject({ sent: 1, removed: 1 });
  expect(sent.map((s) => s.endpoint)).toEqual([`https://push.example/${user.id}/new`]);
  const { data } = await admin.from("push_subscriptions").select("device_label").eq("user_id", user.id);
  expect(data).toEqual([{ device_label: "new" }]);
});

test("a temporary failure is retried, at most three times", async () => {
  await subscribe(user, "phone");
  await notify(user);
  const { sent, send } = recorder({ [`https://push.example/${user.id}/phone`]: 503 });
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

  await other.client.rpc("delete_push_subscription", { p_endpoint: `https://push.example/${user.id}/phone` });
  expect((await admin.from("push_subscriptions").select("id")).data).toHaveLength(1);
  await user.client.rpc("delete_push_subscription", { p_endpoint: `https://push.example/${user.id}/phone` });
  expect((await admin.from("push_subscriptions").select("id")).data).toEqual([]);

  const save = (fields: Record<string, unknown>) => user.client.rpc("save_notification_preferences", { p_fields: fields });
  await expectError(save({ quiet_start: "25:00", quiet_end: "07:00" }), "invalid_input");
  await expectError(save({ timezone: "Europe/Zurihc" }), "invalid_timezone");
  await expectError(save({ muted_kinds: "all" }), "invalid_input");
  await expectError(
    user.client.rpc("save_push_subscription", { p_endpoint: "http://insecure.example/x", p_p256dh: "k", p_auth: "a", p_label: "x" }),
    "invalid_input",
  );
  expect((await other.client.from("notification_preferences").select("*")).data).toEqual([]);
});

test("a device that signs in as someone else moves to that person", async () => {
  const endpoint = "https://push.example/shared-phone";
  await user.client.rpc("save_push_subscription", { p_endpoint: endpoint, p_p256dh: "k", p_auth: "a", p_label: "phone" });
  await g.users[2].client.rpc("save_push_subscription", { p_endpoint: endpoint, p_p256dh: "k", p_auth: "a", p_label: "phone" });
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
