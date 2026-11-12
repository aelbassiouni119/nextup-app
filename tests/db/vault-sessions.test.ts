import { beforeEach, expect, test } from "vitest";
import { admin, sql, type TestUser } from "./helpers";
import { advanceClock, dbNow, groupOf, type Loop } from "./loop";

let g: Loop;
let user: TestUser;

beforeEach(async () => {
  g = await groupOf(3);
  user = g.users[1];
});

const SESSION = "device-1";
const open = async (session = SESSION) =>
  new Date((await admin.rpc("open_vault_session", { p_user: user.id, p_group: g.group, p_session: session })).data);
const touch = async (session = SESSION) => {
  const { data } = await admin.rpc("touch_vault_session", { p_user: user.id, p_group: g.group, p_session: session });
  return data ? new Date(data) : null;
};
const minutesFromNow = async (date: Date) => Math.round((date.getTime() - (await dbNow()).getTime()) / 60_000);

test("a new session lasts five minutes", async () => {
  expect(await minutesFromNow(await open())).toBe(5);
});

test("touching a live session slides it to five minutes from now", async () => {
  await open();
  await advanceClock(3 / 60);
  expect(await minutesFromNow((await touch())!)).toBe(5);
});

test("a session never lasts more than 30 minutes without a new passkey check", async () => {
  await open();
  for (let i = 0; i < 6; i++) {
    await advanceClock(4 / 60);
    await touch();
  }
  // 24 minutes in: the next slide is capped at minute 30.
  expect(await minutesFromNow((await touch())!)).toBe(5);
  await advanceClock(4 / 60); // minute 28
  expect(await minutesFromNow((await touch())!)).toBe(2);
  await advanceClock(3 / 60); // minute 31
  expect(await touch()).toBeNull();
});

test("touching does nothing for an expired or missing session", async () => {
  expect(await touch()).toBeNull();
  await open();
  await advanceClock(6 / 60);
  expect(await touch()).toBeNull();
});

test("unlocking again after expiry starts a fresh 30-minute allowance", async () => {
  await open();
  await advanceClock(40 / 60);
  expect(await minutesFromNow(await open())).toBe(5);
  const [{ started_at }] = await sql`select started_at from public.vault_unlock_sessions where user_id = ${user.id}`;
  expect(Math.abs(started_at.getTime() - (await dbNow()).getTime())).toBeLessThan(5000);
});

test("a session belongs to one device: another device cannot slide it", async () => {
  await open("device-1");
  expect(await touch("device-2")).toBeNull();
  expect(await touch("device-1")).not.toBeNull();
});

const store = (kind: string, challenge: string, who = user) =>
  admin.rpc("store_webauthn_challenge", { p_user: who.id, p_kind: kind, p_challenge: challenge, p_group: g.group });
const consume = async (kind: string, who = user) =>
  (await admin.rpc("consume_webauthn_challenge", { p_user: who.id, p_kind: kind })).data as { challenge: string; group_id: string }[];

test("a challenge can be used once", async () => {
  await store("unlock", "abc");
  expect(await consume("unlock")).toEqual([{ challenge: "abc", group_id: g.group }]);
  expect(await consume("unlock")).toEqual([]);
});

test("a challenge belongs to one person and one kind of ceremony", async () => {
  await store("unlock", "abc");
  expect(await consume("unlock", g.users[2])).toEqual([]);
  expect(await consume("register")).toEqual([]);
  expect(await consume("unlock")).toHaveLength(1);
});

test("a challenge expires after two minutes", async () => {
  await store("unlock", "abc");
  await advanceClock(3 / 60);
  expect(await consume("unlock")).toEqual([]);
});

test("asking for a new challenge replaces the old one", async () => {
  await store("unlock", "first");
  await store("unlock", "second");
  expect((await consume("unlock")).map((c) => c.challenge)).toEqual(["second"]);
});

test("clients cannot call the session or challenge functions", async () => {
  const calls: [string, Record<string, unknown>][] = [
    ["open_vault_session", { p_user: user.id, p_group: g.group, p_session: "x" }],
    ["touch_vault_session", { p_user: user.id, p_group: g.group, p_session: "x" }],
    ["store_webauthn_challenge", { p_user: user.id, p_kind: "unlock", p_challenge: "x", p_group: g.group }],
    ["consume_webauthn_challenge", { p_user: user.id, p_kind: "unlock" }],
  ];
  for (const [name, args] of calls) {
    expect((await user.client.rpc(name, args)).error, name).not.toBeNull();
  }
});
