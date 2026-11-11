import { beforeEach, expect, test } from "vitest";
import { buildWorld, insertMember, type World } from "./fixtures";
import { admin, expectError, type TestUser } from "./helpers";

let w: World;

beforeEach(async () => {
  w = await buildWorld();
});

async function roles(group: string): Promise<Record<string, string>> {
  const { data } = await admin.from("group_members").select("user_id, role").eq("group_id", group);
  return Object.fromEntries(data!.map((m) => [m.user_id, m.role]));
}

const create = (user: TestUser, args: Record<string, unknown>) => user.client.rpc("create_group", args);

const update = (user: TestUser, group: string, overrides: Record<string, unknown> = {}) =>
  user.client.rpc("update_group", {
    p_group: group,
    p_name: "Renamed",
    p_description: "New description",
    p_timezone: "Europe/Berlin",
    p_currency: "EUR",
    ...overrides,
  });

test("creator becomes owner and sees the group", async () => {
  const { data: id, error } = await create(w.D, { p_name: "Go-Kart Crew" });
  expect(error).toBeNull();
  expect(await roles(id)).toEqual({ [w.D.id]: "owner" });
  const { data } = await w.D.client.from("groups").select("name").eq("id", id);
  expect(data).toEqual([{ name: "Go-Kart Crew" }]);
});

test("defaults are Europe/Zurich and CHF", async () => {
  const { data: id } = await create(w.D, { p_name: "Defaults" });
  const { data } = await admin.from("groups").select("timezone, currency").eq("id", id).single();
  expect(data).toEqual({ timezone: "Europe/Zurich", currency: "CHF" });
});

test("the name is trimmed, and an empty or 61-character name is refused", async () => {
  const { data: id } = await create(w.D, { p_name: "  Padded  " });
  const { data } = await admin.from("groups").select("name").eq("id", id).single();
  expect(data!.name).toBe("Padded");
  await expectError(create(w.D, { p_name: "   " }), "invalid_input");
  await expectError(create(w.D, { p_name: "x".repeat(61) }), "invalid_input");
});

test("unknown timezone is refused and nothing is written", async () => {
  await expectError(create(w.D, { p_name: "Typo", p_timezone: "Europe/Zurihc" }), "invalid_timezone");
  const { data } = await admin.from("groups").select("id").eq("name", "Typo");
  expect(data).toEqual([]);

  await expectError(update(w.A, w.G1, { p_timezone: "Europe/Zurihc" }), "invalid_timezone");
  const group = await admin.from("groups").select("name, timezone").eq("id", w.G1).single();
  expect(group.data).toEqual({ name: "Group One", timezone: "Europe/Zurich" });
});

test("a malformed currency is refused", async () => {
  await expectError(create(w.D, { p_name: "Money", p_currency: "francs" }), "invalid_input");
});

test("a sixth group on the same day is refused", async () => {
  for (let i = 0; i < 5; i++) {
    expect((await create(w.D, { p_name: `Group ${i}` })).error).toBeNull();
  }
  await expectError(create(w.D, { p_name: "One too many" }), "too_many_groups");
});

test("member cannot update the group; admin and owner can", async () => {
  await expectError(update(w.B, w.G1), "forbidden");
  await expectError(update(w.C, w.G1), "forbidden");

  await insertMember(w.G1, w.D, "admin");
  expect((await update(w.D, w.G1)).error).toBeNull();
  const { data } = await admin.from("groups").select("name, timezone, currency").eq("id", w.G1).single();
  expect(data).toEqual({ name: "Renamed", timezone: "Europe/Berlin", currency: "EUR" });
});

test("owner promotes member to admin; admin cannot change roles", async () => {
  const promote = await w.A.client.rpc("set_member_role", { p_group: w.G1, p_user: w.B.id, p_role: "admin" });
  expect(promote.error).toBeNull();
  expect((await roles(w.G1))[w.B.id]).toBe("admin");

  await insertMember(w.G1, w.D, "member");
  await expectError(
    w.B.client.rpc("set_member_role", { p_group: w.G1, p_user: w.D.id, p_role: "admin" }),
    "forbidden",
  );
});

test("set_member_role cannot create an owner or touch a non-member", async () => {
  await expectError(
    w.A.client.rpc("set_member_role", { p_group: w.G1, p_user: w.B.id, p_role: "owner" }),
    "invalid_input",
  );
  await expectError(
    w.A.client.rpc("set_member_role", { p_group: w.G1, p_user: w.C.id, p_role: "admin" }),
    "not_a_member",
  );
});

test("nobody can demote or remove the owner", async () => {
  await insertMember(w.G1, w.D, "admin");
  await expectError(
    w.A.client.rpc("set_member_role", { p_group: w.G1, p_user: w.A.id, p_role: "member" }),
    "owner_required",
  );
  await expectError(w.D.client.rpc("remove_member", { p_group: w.G1, p_user: w.A.id }), "owner_required");
  await expectError(w.A.client.rpc("remove_member", { p_group: w.G1, p_user: w.A.id }), "owner_required");
  expect((await roles(w.G1))[w.A.id]).toBe("owner");
});

test("admin can remove a member but not another admin; member can remove nobody", async () => {
  await insertMember(w.G1, w.C, "admin");
  await insertMember(w.G1, w.D, "admin");

  await expectError(w.C.client.rpc("remove_member", { p_group: w.G1, p_user: w.D.id }), "forbidden");
  await expectError(w.B.client.rpc("remove_member", { p_group: w.G1, p_user: w.D.id }), "forbidden");

  expect((await w.C.client.rpc("remove_member", { p_group: w.G1, p_user: w.B.id })).error).toBeNull();
  expect((await roles(w.G1))[w.B.id]).toBeUndefined();

  expect((await w.A.client.rpc("remove_member", { p_group: w.G1, p_user: w.D.id })).error).toBeNull();
  expect((await roles(w.G1))[w.D.id]).toBeUndefined();
});

test("an outsider cannot remove members of another group", async () => {
  await expectError(w.C.client.rpc("remove_member", { p_group: w.G1, p_user: w.B.id }), "forbidden");
});

test("sole owner with other members cannot leave", async () => {
  await expectError(w.A.client.rpc("leave_group", { p_group: w.G1 }), "owner_required");
  expect((await roles(w.G1))[w.A.id]).toBe("owner");
});

test("transfer_ownership leaves exactly one owner and the old owner is admin", async () => {
  const { error } = await w.A.client.rpc("transfer_ownership", { p_group: w.G1, p_new_owner: w.B.id });
  expect(error).toBeNull();
  expect(await roles(w.G1)).toEqual({ [w.A.id]: "admin", [w.B.id]: "owner" });
});

test("only the owner can transfer ownership, and only to a member", async () => {
  await expectError(
    w.B.client.rpc("transfer_ownership", { p_group: w.G1, p_new_owner: w.B.id }),
    "forbidden",
  );
  await expectError(
    w.A.client.rpc("transfer_ownership", { p_group: w.G1, p_new_owner: w.C.id }),
    "not_a_member",
  );
});

test("member leaves and can no longer read the group", async () => {
  expect((await w.B.client.rpc("leave_group", { p_group: w.G1 })).error).toBeNull();
  const { data } = await w.B.client.from("groups").select("id");
  expect(data).toEqual([]);
});

test("leaving a group you are not in is refused", async () => {
  await expectError(w.C.client.rpc("leave_group", { p_group: w.G1 }), "not_a_member");
});

test("last person leaving deletes the group", async () => {
  expect((await w.C.client.rpc("leave_group", { p_group: w.G2 })).error).toBeNull();
  const { data } = await admin.from("groups").select("id").eq("id", w.G2);
  expect(data).toEqual([]);
});

test("role changes and removals appear in audit_log for members of that group only", async () => {
  await insertMember(w.G1, w.D, "member");
  await w.A.client.rpc("set_member_role", { p_group: w.G1, p_user: w.B.id, p_role: "admin" });
  await w.A.client.rpc("remove_member", { p_group: w.G1, p_user: w.D.id });

  const mine = await w.B.client.from("audit_log").select("action").eq("group_id", w.G1).order("id");
  expect(mine.data!.map((r) => r.action)).toEqual(["member.role_changed", "member.removed"]);

  const theirs = await w.C.client.from("audit_log").select("action").eq("group_id", w.G1);
  expect(theirs.data).toEqual([]);
});

test("update_profile saves a trimmed name and bio", async () => {
  const { error } = await w.B.client.rpc("update_profile", { p_display_name: "  Bea  ", p_bio: "Hi" });
  expect(error).toBeNull();
  const { data } = await admin.from("profiles").select("display_name, bio").eq("id", w.B.id).single();
  expect(data).toEqual({ display_name: "Bea", bio: "Hi" });
});

test("update_profile rejects an empty or 41-character display name and a 161-character bio", async () => {
  await expectError(w.B.client.rpc("update_profile", { p_display_name: "  ", p_bio: null }), "invalid_input");
  await expectError(
    w.B.client.rpc("update_profile", { p_display_name: "x".repeat(41), p_bio: null }),
    "invalid_input",
  );
  await expectError(
    w.B.client.rpc("update_profile", { p_display_name: "Bea", p_bio: "x".repeat(161) }),
    "invalid_input",
  );
});
