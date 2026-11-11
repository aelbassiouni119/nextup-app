import { beforeEach, expect, test } from "vitest";
import {
  clientIp,
  decideCodeRequest,
  handleCodeRequest,
  INVITE_NEW_ACCOUNT_CAP,
} from "@/server/auth/request-code";
import { insertGroup } from "./fixtures";
import { admin, createUser, resetDb, sql } from "./helpers";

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

// --- Accounts that exist but were never signed in to ("pending") ---------------------------

async function pendingUser(email: string): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  return data.user.id;
}

async function openInvitation(): Promise<{ id: string; token: string }> {
  const owner = await createUser("inviter@test.dev");
  const group = await insertGroup("Inviters", owner);
  const { data, error } = await owner.client.rpc("create_invitation", { p_group: group, p_max_uses: 50 });
  if (error) throw new Error(error.message);
  return data[0];
}

test("an account that was created but never signed in to gets no code without an invitation", async () => {
  process.env.BOOTSTRAP_EMAIL = "";
  await pendingUser("pending@test.dev");
  expect(await decideCodeRequest({ email: "pending@test.dev" })).toBe("deny");
});

test("a never-signed-in account still needs a live invitation, so revoking closes the door", async () => {
  process.env.BOOTSTRAP_EMAIL = "";
  const { id, token } = await openInvitation();
  await pendingUser("pending@test.dev");
  expect(await decideCodeRequest({ email: "pending@test.dev", inviteToken: token })).toBe("send_new");
  await admin.from("group_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  expect(await decideCodeRequest({ email: "pending@test.dev", inviteToken: token })).toBe("deny");
});

test("stale never-signed-in accounts are purged; real and recent ones are kept", async () => {
  const stale = await pendingUser("stale@test.dev");
  await pendingUser("recent@test.dev");
  const real = await createUser("real@test.dev");
  await sql`update auth.users set created_at = now() - interval '2 hours' where id in (${stale}, ${real.id})`;

  const { data: purged } = await admin.rpc("purge_unverified_users");
  expect(purged).toBe(1);

  const { data } = await admin.from("profiles").select("email").order("email");
  expect(data!.map((p) => p.email)).toEqual(["real@test.dev", "recent@test.dev"]);
});

// --- The request handler: limits, silence, and deferred sending ----------------------------

function harness() {
  const sent: string[] = [];
  const tasks: (() => Promise<void>)[] = [];
  return {
    sent,
    deps: {
      send: async (email: string) => {
        sent.push(email);
      },
      defer: (task: () => Promise<void>) => {
        tasks.push(task);
      },
    },
    flush: async () => {
      for (const task of tasks.splice(0)) await task();
    },
  };
}

test("the reply comes back before any email is sent", async () => {
  const h = harness();
  const result = await handleCodeRequest({ email: BOOTSTRAP, next: "/", ip: "10.0.0.1" }, h.deps);
  expect(result).toBe("ok");
  expect(h.sent).toEqual([]);
  await h.flush();
  expect(h.sent).toEqual([BOOTSTRAP]);
});

test("a denied address gets the same reply and no email", async () => {
  const h = harness();
  expect(await handleCodeRequest({ email: "stranger@test.dev", next: "/", ip: "10.0.0.1" }, h.deps)).toBe("ok");
  await h.flush();
  expect(h.sent).toEqual([]);
});

test("hammering someone's address does not lock them out: extra requests are quietly dropped", async () => {
  await createUser("victim@test.dev");
  const h = harness();
  for (let i = 0; i < 7; i++) {
    const result = await handleCodeRequest(
      { email: "victim@test.dev", next: "/", ip: `10.0.1.${i}` },
      h.deps,
    );
    expect(result, `request ${i + 1}`).toBe("ok");
  }
  await h.flush();
  expect(h.sent).toHaveLength(5);
});

test("one network address is cut off after 20 requests in the window", async () => {
  const h = harness();
  for (let i = 0; i < 20; i++) {
    expect(await handleCodeRequest({ email: `u${i}@test.dev`, next: "/", ip: "10.0.2.2" }, h.deps)).toBe("ok");
  }
  expect(await handleCodeRequest({ email: "u21@test.dev", next: "/", ip: "10.0.2.2" }, h.deps)).toBe(
    "rate_limited",
  );
});

test("one invitation link can create only a bounded number of new accounts per day", async () => {
  process.env.BOOTSTRAP_EMAIL = "";
  const { token } = await openInvitation();
  const h = harness();
  for (let i = 0; i < INVITE_NEW_ACCOUNT_CAP + 3; i++) {
    await handleCodeRequest(
      { email: `new${i}@test.dev`, inviteToken: token, next: "/", ip: `10.1.${Math.floor(i / 200)}.${i % 200}` },
      h.deps,
    );
  }
  await h.flush();
  expect(h.sent).toHaveLength(INVITE_NEW_ACCOUNT_CAP);
});

test("the caller's address is taken from the proxy's header, not from what the client claims first", () => {
  const headers = (init: Record<string, string>) => new Headers(init);
  expect(clientIp(headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "1.1.1.1" }))).toBe("203.0.113.9");
  expect(clientIp(headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
  expect(clientIp(headers({}))).toBe("unknown");
});
