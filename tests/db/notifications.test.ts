import { beforeEach, expect, test } from "vitest";
import { admin, createUser, sql } from "./helpers";
import { groupOf, type Loop } from "./loop";

let g: Loop;

beforeEach(async () => {
  g = await groupOf(4);
});

const notifyGroup = (dedupe: string, except: string | null = null) => sql`
  select public.notify_group(${g.group}::uuid, 'proposal_submitted', 'New idea', 'Go-karting',
                             ${"/g/" + g.group + "/week"}, ${dedupe}, ${except}::uuid)`;

test("notify_group reaches every member except the excluded one", async () => {
  await notifyGroup("k1", g.users[0].id);
  const { data } = await admin.from("notifications").select("user_id");
  expect(data!.map((n) => n.user_id).sort()).toEqual(g.users.slice(1).map((u) => u.id).sort());
});

test("the same dedupe key is delivered once", async () => {
  await notifyGroup("k1");
  await notifyGroup("k1");
  await notifyGroup("k2");
  const { data } = await admin.from("notifications").select("id").eq("user_id", g.users[1].id);
  expect(data).toHaveLength(2);
});

test("a user reads only their own notifications", async () => {
  await notifyGroup("k1");
  const mine = await g.users[1].client.from("notifications").select("user_id, title, link, read_at");
  expect(mine.data).toEqual([
    { user_id: g.users[1].id, title: "New idea", link: `/g/${g.group}/week`, read_at: null },
  ]);
  const outsider = await createUser("outsider@test.dev");
  expect((await outsider.client.from("notifications").select("id")).data).toEqual([]);
});

test("mark_notifications_read marks only the caller's rows and returns the count", async () => {
  await notifyGroup("k1");
  await notifyGroup("k2");
  const { data: marked } = await g.users[1].client.rpc("mark_notifications_read");
  expect(marked).toBe(2);
  const { data: again } = await g.users[1].client.rpc("mark_notifications_read");
  expect(again).toBe(0);
  const others = await admin.from("notifications").select("id").eq("user_id", g.users[2].id).is("read_at", null);
  expect(others.data).toHaveLength(2);
});

test("specific ids can be marked read, and someone else's ids are ignored", async () => {
  await notifyGroup("k1");
  const { data: rows } = await admin.from("notifications").select("id, user_id");
  const mine = rows!.find((r) => r.user_id === g.users[1].id)!.id;
  const theirs = rows!.find((r) => r.user_id === g.users[2].id)!.id;
  const { data: marked } = await g.users[1].client.rpc("mark_notifications_read", { p_ids: [mine, theirs] });
  expect(marked).toBe(1);
});

test("clients cannot insert notifications or call notify", async () => {
  const me = g.users[1];
  const insert = await me.client.from("notifications").insert({
    user_id: g.users[2].id, group_id: g.group, kind: "x", title: "t", body: "b", link: "/", dedupe_key: "z",
  });
  expect(insert.error).not.toBeNull();
  const args = { p_group: g.group, p_kind: "x", p_title: "t", p_body: "b", p_link: "/", p_dedupe: "z" };
  expect((await me.client.rpc("notify_group", args)).error).not.toBeNull();
  expect((await me.client.rpc("notify", { ...args, p_user: g.users[2].id })).error).not.toBeNull();
});
