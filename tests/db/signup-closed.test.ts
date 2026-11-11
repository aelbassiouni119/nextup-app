import { beforeAll, expect, test } from "vitest";
import { buildWorld, type World } from "./fixtures";
import { admin, anonClient } from "./helpers";

let w: World;

beforeAll(async () => {
  w = await buildWorld();
});

async function userCount(): Promise<number> {
  const { data } = await admin.auth.admin.listUsers();
  return data.users.length;
}

test("a stranger cannot register by calling the auth server directly", async () => {
  const before = await userCount();

  const signUp = await anonClient().auth.signUp({ email: "stranger@test.dev", password: "long-enough-password-1" });
  expect(signUp.error).not.toBeNull();

  const otp = await anonClient().auth.signInWithOtp({
    email: "stranger2@test.dev",
    options: { shouldCreateUser: true },
  });
  expect(otp.error).not.toBeNull();

  expect(await userCount()).toBe(before);
});

test("accounts have no password to sign in with", async () => {
  const attempt = await anonClient().auth.signInWithPassword({ email: w.A.email, password: "" });
  expect(attempt.error).not.toBeNull();
  expect(attempt.data.session).toBeNull();
});

test("internal database helpers cannot be called by signed-in or signed-out clients", async () => {
  const calls: [string, Record<string, unknown>][] = [
    ["role_in_group", { p_group: w.G1, p_user: w.A.id }],
    ["hash_invitation_token", { p_token: "x" }],
    ["assert_valid_group_fields", { p_name: "x", p_description: "", p_timezone: "UTC", p_currency: "CHF" }],
    ["auth_user_state", { p_email: w.A.email }],
    ["purge_unverified_users", {}],
    ["check_rate_limit", { p_key: "k", p_max: 1, p_window_seconds: 60 }],
    ["log_audit", { p_group: w.G1, p_action: "x", p_target: {} }],
  ];
  for (const [name, args] of calls) {
    expect((await w.A.client.rpc(name, args)).error, `authenticated ${name}`).not.toBeNull();
    expect((await anonClient().rpc(name, args)).error, `anon ${name}`).not.toBeNull();
  }
});

test("signed-out clients cannot call any function that changes data", async () => {
  const calls: [string, Record<string, unknown>][] = [
    ["create_group", { p_name: "x" }],
    ["update_group", { p_group: w.G1, p_name: "x", p_description: "", p_timezone: "UTC", p_currency: "CHF" }],
    ["create_invitation", { p_group: w.G1 }],
    ["revoke_invitation", { p_id: w.G1 }],
    ["accept_invitation", { p_token: "x" }],
    ["set_member_role", { p_group: w.G1, p_user: w.B.id, p_role: "admin" }],
    ["transfer_ownership", { p_group: w.G1, p_new_owner: w.B.id }],
    ["remove_member", { p_group: w.G1, p_user: w.B.id }],
    ["leave_group", { p_group: w.G1 }],
    ["update_profile", { p_display_name: "x", p_bio: null }],
  ];
  for (const [name, args] of calls) {
    expect((await anonClient().rpc(name, args)).error, name).not.toBeNull();
  }
  const { data } = await admin.from("group_members").select("user_id").eq("group_id", w.G1);
  expect(data).toHaveLength(2);
});
