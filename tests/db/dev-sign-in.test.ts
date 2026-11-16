import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { devSignInToken } from "@/server/auth/dev-code";
import { admin, anonClient, createUser, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("MAILPIT_URL", "http://127.0.0.1:55324");
  vi.stubEnv("BOOTSTRAP_EMAIL", "owner@test.dev");
});
afterEach(() => vi.unstubAllEnvs());

async function signsIn(token: string | null): Promise<string | undefined> {
  expect(token).toBeTruthy();
  const verified = await anonClient().auth.verifyOtp({ type: "email", token_hash: token! });
  expect(verified.error).toBeNull();
  return verified.data.user?.email;
}

test("an account that never signed in (seeded demo member) can sign in without a code", async () => {
  const created = await admin.auth.admin.createUser({ email: "mara@demo.nextup.test", email_confirm: true });
  expect(created.error).toBeNull();
  expect(await signsIn(await devSignInToken(" Mara@demo.nextup.test "))).toBe("mara@demo.nextup.test");
});

test("an existing member can sign in without a code", async () => {
  await createUser("a@test.dev");
  expect(await signsIn(await devSignInToken("a@test.dev"))).toBe("a@test.dev");
});

test("the bootstrap owner of an empty app gets an account", async () => {
  expect(await signsIn(await devSignInToken("owner@test.dev"))).toBe("owner@test.dev");
});

test("an unknown address without an invitation is still refused and no account is created", async () => {
  expect(await devSignInToken("stranger@test.dev")).toBeNull();
  const state = await admin.rpc("auth_user_state", { p_email: "stranger@test.dev" });
  expect(state.data).toBe("none");
});

test("outside local development nobody gets a token", async () => {
  await createUser("a@test.dev");
  vi.stubEnv("NODE_ENV", "production");
  expect(await devSignInToken("a@test.dev")).toBeNull();
});
