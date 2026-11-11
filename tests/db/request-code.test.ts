import { beforeEach, expect, test } from "vitest";
import { decideCodeRequest } from "@/server/auth/request-code";
import { insertGroup } from "./fixtures";
import { admin, createUser, resetDb } from "./helpers";

const BOOTSTRAP = "owner@test.dev";

beforeEach(async () => {
  await resetDb();
  process.env.BOOTSTRAP_EMAIL = BOOTSTRAP;
});

test("unknown email without invitation is denied", async () => {
  expect(await decideCodeRequest({ email: "stranger@test.dev" })).toBe("deny");
});

test("existing user is allowed", async () => {
  await createUser("a@test.dev");
  expect(await decideCodeRequest({ email: "a@test.dev" })).toBe("send_existing");
});

test("existing user is matched ignoring case and spaces", async () => {
  await createUser("a@test.dev");
  expect(await decideCodeRequest({ email: "  A@Test.dev " })).toBe("send_existing");
});

test("bootstrap email is allowed while no group exists", async () => {
  expect(await decideCodeRequest({ email: BOOTSTRAP })).toBe("send_new");
  expect(await decideCodeRequest({ email: " Owner@Test.dev" })).toBe("send_new");
});

test("bootstrap email is denied once any group exists", async () => {
  const someone = await createUser("a@test.dev");
  await insertGroup("Existing", someone);
  expect(await decideCodeRequest({ email: BOOTSTRAP })).toBe("deny");
});

test("an unset bootstrap email allows nobody", async () => {
  process.env.BOOTSTRAP_EMAIL = "";
  expect(await decideCodeRequest({ email: "" })).toBe("deny");
  expect(await decideCodeRequest({ email: BOOTSTRAP })).toBe("deny");
});

test("rate limit trips on the sixth request in the window", async () => {
  const hit = async () =>
    (await admin.rpc("check_rate_limit", { p_key: "email:x@test.dev", p_max: 5, p_window_seconds: 900 })).data;
  for (let i = 0; i < 5; i++) expect(await hit()).toBe(true);
  expect(await hit()).toBe(false);
});
