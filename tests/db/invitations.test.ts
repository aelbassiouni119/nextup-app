import { beforeEach, expect, test } from "vitest";
import { decideCodeRequest } from "@/server/auth/request-code";
import { buildWorld, insertMember, type World } from "./fixtures";
import { admin, anonClient, createUser, expectError, type TestUser } from "./helpers";

let w: World;

beforeEach(async () => {
  w = await buildWorld();
});

async function invite(
  by: TestUser,
  group: string,
  options: { p_email?: string; p_expires_hours?: number; p_max_uses?: number } = {},
): Promise<{ id: string; token: string }> {
  const { data, error } = await by.client.rpc("create_invitation", { p_group: group, ...options });
  if (error) throw new Error(error.message);
  return data[0];
}

const accept = (user: TestUser, token: string) => user.client.rpc("accept_invitation", { p_token: token });

async function roleOf(user: TestUser, group: string): Promise<string | undefined> {
  const { data } = await admin
    .from("group_members")
    .select("role")
    .eq("group_id", group)
    .eq("user_id", user.id);
  return data?.[0]?.role;
}

async function usesOf(id: string): Promise<number> {
  const { data } = await admin.from("group_invitations").select("uses").eq("id", id).single();
  return data!.uses;
}

test("an owner's invitation lets an outsider join the right group as member", async () => {
  const { token } = await invite(w.A, w.G1);
  const { data, error } = await accept(w.D, token);
  expect(error).toBeNull();
  expect(data).toBe(w.G1);
  expect(await roleOf(w.D, w.G1)).toBe("member");
  expect(await roleOf(w.D, w.G2)).toBeUndefined();
});

test("an admin can create an invitation", async () => {
  await insertMember(w.G1, w.D, "admin");
  const { token } = await invite(w.D, w.G1);
  expect(token.length).toBeGreaterThanOrEqual(40);
});

test("plain member cannot create an invitation", async () => {
  await expectError(w.B.client.rpc("create_invitation", { p_group: w.G1 }), "forbidden");
});

test("an outsider cannot create an invitation for someone else's group", async () => {
  await expectError(w.C.client.rpc("create_invitation", { p_group: w.G1 }), "forbidden");
});

test("revoked invitation fails", async () => {
  const { id, token } = await invite(w.A, w.G1);
  expect((await w.A.client.rpc("revoke_invitation", { p_id: id })).error).toBeNull();
  await expectError(accept(w.D, token), "invite_revoked");
  expect(await roleOf(w.D, w.G1)).toBeUndefined();
});

test("a member or outsider cannot revoke an invitation", async () => {
  const { id } = await invite(w.A, w.G1);
  await expectError(w.B.client.rpc("revoke_invitation", { p_id: id }), "forbidden");
  await expectError(w.C.client.rpc("revoke_invitation", { p_id: id }), "forbidden");
});

test("expired invitation fails", async () => {
  const { id, token } = await invite(w.A, w.G1);
  await admin
    .from("group_invitations")
    .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
    .eq("id", id);
  await expectError(accept(w.D, token), "invite_expired");
});

test("single-use invitation fails for the second person", async () => {
  const { token } = await invite(w.A, w.G1);
  expect((await accept(w.D, token)).error).toBeNull();
  await expectError(accept(w.C, token), "invite_used");
});

test("a multi-use invitation admits exactly max_uses people", async () => {
  const { token } = await invite(w.A, w.G1, { p_max_uses: 2 });
  const E = await createUser("e@test.dev");
  expect((await accept(w.C, token)).error).toBeNull();
  expect((await accept(w.D, token)).error).toBeNull();
  await expectError(accept(E, token), "invite_used");
});

test("two simultaneous accepts of a single-use invitation: exactly one succeeds", async () => {
  const { token } = await invite(w.A, w.G1);
  const results = await Promise.all([accept(w.C, token), accept(w.D, token)]);
  expect(results.filter((r) => r.error === null)).toHaveLength(1);
  expect(results.find((r) => r.error)?.error?.message).toBe("invite_used");
  const { data } = await admin.from("group_members").select("user_id").eq("group_id", w.G1);
  expect(data).toHaveLength(3);
});

test("email-bound invitation rejects another email", async () => {
  const { token } = await invite(w.A, w.G1, { p_email: "c@test.dev" });
  await expectError(accept(w.D, token), "invite_wrong_email");
});

test("email-bound invitation matches ignoring case and spaces", async () => {
  const { token } = await invite(w.A, w.G1, { p_email: " C@Test.dev " });
  expect((await accept(w.C, token)).error).toBeNull();
  expect(await roleOf(w.C, w.G1)).toBe("member");
});

test("existing member accepting again gets the group id and uses stays unchanged", async () => {
  const { id, token } = await invite(w.A, w.G1);
  const { data, error } = await accept(w.B, token);
  expect(error).toBeNull();
  expect(data).toBe(w.G1);
  expect(await usesOf(id)).toBe(0);
  expect(await roleOf(w.B, w.G1)).toBe("member");
});

test("unknown token fails", async () => {
  await expectError(accept(w.D, "not-a-real-token"), "invite_invalid");
});

test("a signed-out visitor cannot accept an invitation", async () => {
  const { token } = await invite(w.A, w.G1);
  const { error } = await anonClient().rpc("accept_invitation", { p_token: token });
  expect(error).not.toBeNull();
});

test("token is not stored in plain text", async () => {
  const { token } = await invite(w.A, w.G1);
  const { data } = await admin.from("group_invitations").select("token_hash");
  expect(data).toHaveLength(1);
  expect(data![0].token_hash).not.toBe(token);
  expect(data![0].token_hash).toMatch(/^[0-9a-f]{64}$/);
});

test("expiry and use limits are validated", async () => {
  await expectError(w.A.client.rpc("create_invitation", { p_group: w.G1, p_expires_hours: 0 }), "invalid_input");
  await expectError(w.A.client.rpc("create_invitation", { p_group: w.G1, p_expires_hours: 721 }), "invalid_input");
  await expectError(w.A.client.rpc("create_invitation", { p_group: w.G1, p_max_uses: 51 }), "invalid_input");
});

test("a user can belong to two groups after accepting a second invitation", async () => {
  const { token } = await invite(w.C, w.G2);
  expect((await accept(w.B, token)).error).toBeNull();
  const { data } = await w.B.client.from("groups").select("id");
  expect(data!.map((g) => g.id).sort()).toEqual([w.G1, w.G2].sort());
});

test("peek shows the group name to a signed-out visitor, and nothing for an unknown token", async () => {
  const { token } = await invite(w.A, w.G1, { p_email: "new@test.dev" });
  const peek = await anonClient().rpc("peek_invitation", { p_token: token });
  expect(peek.data).toEqual([{ group_name: "Group One", email: "new@test.dev", valid: true, reason: null }]);
  const unknown = await anonClient().rpc("peek_invitation", { p_token: "nope" });
  expect(unknown.data).toEqual([]);
});

test("peek reports why an invitation is no longer valid", async () => {
  const { id, token } = await invite(w.A, w.G1);
  await w.A.client.rpc("revoke_invitation", { p_id: id });
  const peek = await anonClient().rpc("peek_invitation", { p_token: token });
  expect(peek.data).toEqual([{ group_name: "Group One", email: null, valid: false, reason: "invite_revoked" }]);
});

test("creating, revoking and joining are written to the audit log", async () => {
  const { id, token } = await invite(w.A, w.G1);
  await accept(w.D, token);
  await w.A.client.rpc("revoke_invitation", { p_id: id });
  const { data } = await w.A.client.from("audit_log").select("action").eq("group_id", w.G1).order("id");
  expect(data!.map((r) => r.action)).toEqual(["invitation.created", "member.joined", "invitation.revoked"]);
});

test("decideCodeRequest allows a new email with a valid token and denies it once revoked", async () => {
  process.env.BOOTSTRAP_EMAIL = "";
  const { id, token } = await invite(w.A, w.G1);
  expect(await decideCodeRequest({ email: "new@test.dev", inviteToken: token })).toBe("send_new");
  await w.A.client.rpc("revoke_invitation", { p_id: id });
  expect(await decideCodeRequest({ email: "new@test.dev", inviteToken: token })).toBe("deny");
});

test("decideCodeRequest respects the email an invitation is bound to", async () => {
  process.env.BOOTSTRAP_EMAIL = "";
  const { token } = await invite(w.A, w.G1, { p_email: "new@test.dev" });
  expect(await decideCodeRequest({ email: "other@test.dev", inviteToken: token })).toBe("deny");
  expect(await decideCodeRequest({ email: " New@Test.dev", inviteToken: token })).toBe("send_new");
});
