import { beforeAll, expect, test } from "vitest";
import { buildWorld, type World } from "./fixtures";
import { admin, anonClient } from "./helpers";

let w: World;

beforeAll(async () => {
  w = await buildWorld();
  await admin.from("group_invitations").insert({
    group_id: w.G1,
    token_hash: "0".repeat(64),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    created_by: w.A.id,
  });
  await admin.from("audit_log").insert({ group_id: w.G1, actor_id: w.A.id, action: "test.entry" });
});

test("members see only their own groups", async () => {
  const { data } = await w.B.client.from("groups").select("id");
  expect(data!.map((g) => g.id)).toEqual([w.G1]);
});

test("outsider cannot read a group by id", async () => {
  const { data } = await w.C.client.from("groups").select("id").eq("id", w.G1);
  expect(data).toEqual([]);
});

test("outsider cannot read members, invitations or audit log of another group", async () => {
  for (const table of ["group_members", "group_invitations", "audit_log"]) {
    const { data } = await w.C.client.from(table).select("*").eq("group_id", w.G1);
    expect(data, table).toEqual([]);
  }
});

test("a member can read the members and audit log of their own group", async () => {
  const members = await w.B.client.from("group_members").select("user_id").eq("group_id", w.G1);
  expect(members.data).toHaveLength(2);
  const audit = await w.B.client.from("audit_log").select("action").eq("group_id", w.G1);
  expect(audit.data).toHaveLength(1);
});

test("profiles are visible only to people who share a group", async () => {
  const mate = await w.B.client.from("profiles").select("id").eq("id", w.A.id);
  expect(mate.data).toHaveLength(1);
  const stranger = await w.C.client.from("profiles").select("id").eq("id", w.A.id);
  expect(stranger.data).toEqual([]);
});

test("a new user gets a profile named after their email", async () => {
  const { data } = await w.D.client.from("profiles").select("display_name, email").eq("id", w.D.id);
  expect(data).toEqual([{ display_name: "d", email: "d@test.dev" }]);
});

test("clients cannot write tables directly", async () => {
  const insert = await w.A.client
    .from("group_members")
    .insert({ group_id: w.G2, user_id: w.A.id, role: "member" });
  expect(insert.error).not.toBeNull();

  const update = await w.B.client
    .from("group_members")
    .update({ role: "owner" })
    .eq("user_id", w.B.id)
    .select();
  expect(update.data ?? []).toEqual([]);

  const { data } = await admin.from("group_members").select("role").eq("user_id", w.B.id);
  expect(data).toEqual([{ role: "member" }]);
});

test("plain members cannot read invitations, admins can", async () => {
  const member = await w.B.client.from("group_invitations").select("id");
  expect(member.data).toEqual([]);
  const owner = await w.A.client.from("group_invitations").select("id");
  expect(owner.data).toHaveLength(1);
});

test("a second owner is rejected by the unique index", async () => {
  const { error } = await admin
    .from("group_members")
    .insert({ group_id: w.G1, user_id: w.C.id, role: "owner" });
  expect(error).not.toBeNull();
});

test("anonymous client reads nothing", async () => {
  const anon = anonClient();
  for (const table of ["groups", "profiles", "group_members"]) {
    const { data } = await anon.from(table).select("*");
    expect(data ?? [], table).toEqual([]);
  }
});

test("clients cannot call internal helper functions", async () => {
  const audit = await w.A.client.rpc("log_audit", { p_group: w.G1, p_action: "x", p_target: {} });
  expect(audit.error).not.toBeNull();
  const limit = await w.A.client.rpc("check_rate_limit", { p_key: "k", p_max: 1, p_window_seconds: 60 });
  expect(limit.error).not.toBeNull();
});
