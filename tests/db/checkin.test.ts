import { beforeEach, expect, test } from "vitest";
import { insertMember } from "./fixtures";
import { admin, createUser, expectError, sql, type TestUser } from "./helpers";
import { attendees, eventRow, loopWithEvent, notificationsOf, requestAbsence, runJobs, setClock, voteAll, type EventRow, type Loop } from "./loop";

let g: Loop & { organizer: TestUser; others: TestUser[]; event: EventRow };
let member: TestUser;
let second: TestUser;
let session: string;

const startOf = () => new Date(g.event.starts_at).getTime();
const at = (minutesFromStart: number) => setClock(new Date(startOf() + minutesFromStart * 60_000));

const start = (by: TestUser = g.organizer) => by.client.rpc("start_checkin", { p_event: g.event.id });
const issue = async (by: TestUser = g.organizer) => {
  const { data, error } = await by.client.rpc("issue_checkin_challenge", { p_session: session });
  if (error) throw new Error(error.message);
  return data[0] as { token: string; short_code: string; expires_at: string };
};
const redeem = (who: TestUser, code: string) => who.client.rpc("redeem_checkin", { p_code: code });

/**
 * A refused check-in is an ordinary answer, not a database error: the attempt has to be
 * counted (for the rate limit) even when the code was wrong.
 */
async function expectRefused(call: PromiseLike<{ data: { result: string; reason?: string } | null; error: unknown }>, reason: string) {
  const { data, error } = await call;
  expect(error).toBeNull();
  expect(data).toMatchObject({ result: "refused", reason });
}

beforeEach(async () => {
  g = await loopWithEvent(6);
  [member, second] = g.others.filter((u) => u.id !== g.users[0].id);
  await at(-30);
  const started = await start();
  if (started.error) throw new Error(started.error.message);
  session = started.data;
});

test("only the organizer or an admin starts check-in, and not earlier than an hour before", async () => {
  await expectError(start(member), "forbidden");
  const owner = g.users[0];
  expect((await start(owner)).error).toBeNull();
  await sql`update public.checkin_sessions set ended_at = public.app_now()`;
  await at(-61);
  await expectError(start(), "event_not_started");
});

test("starting twice returns the same session, and tells the expected members once", async () => {
  const again = await start();
  expect(again.data).toBe(session);
  expect(await notificationsOf(member, "checkin_open")).toHaveLength(1);
});

test("a member checks in with the scanned token: attended, by code, and the code is spent", async () => {
  const { token } = await issue();
  const { data, error } = await redeem(member, token);
  expect(error).toBeNull();
  expect(data).toMatchObject({ result: "checked_in", event_id: g.event.id, title: "Go-karting" });
  const { data: row } = await admin.from("event_attendees").select("status, method").eq("event_id", g.event.id).eq("user_id", member.id).single();
  expect(row).toEqual({ status: "attended", method: "qr" });
});

test("a member checks in by typing the 6-digit code", async () => {
  const { short_code } = await issue();
  expect(short_code).toMatch(/^\d{6}$/);
  const { data, error } = await redeem(member, `${g.event.id}:${short_code}`);
  expect(error).toBeNull();
  expect(data.result).toBe("checked_in");
});

test("a used code cannot be used again, and the organizer's screen moves on to a new one", async () => {
  const first = await issue();
  await redeem(member, first.token);
  await expectRefused(redeem(second, first.token), "checkin_used");
  await expectRefused(redeem(second, `${g.event.id}:${first.short_code}`), "checkin_used");
  const next = await issue();
  expect(next.token).not.toBe(first.token);
  expect((await redeem(second, next.token)).error).toBeNull();
});

test("two members redeeming the same code at once: exactly one gets in", async () => {
  const { token } = await issue();
  const results = await Promise.all([redeem(member, token), redeem(second, token)]);
  expect(results.every((r) => r.error === null)).toBe(true);
  expect(results.map((r) => r.data.result).sort()).toEqual(["checked_in", "refused"]);
  expect(results.find((r) => r.data.result === "refused")!.data.reason).toBe("checkin_used");
  const list = await attendees(g.event.id);
  expect(Object.values(list).filter((s) => s === "attended")).toHaveLength(1);
});

test("a code older than 20 seconds is refused", async () => {
  const { token, short_code } = await issue();
  await setClock(new Date(startOf() - 30 * 60_000 + 21_000));
  await expectRefused(redeem(member, token), "checkin_expired");
  await expectRefused(redeem(member, `${g.event.id}:${short_code}`), "checkin_expired");
});

test("the organizer's screen keeps the same code while it is fresh and gets a new one when it is stale", async () => {
  const first = await issue();
  const same = await issue();
  expect(same.token).toBe(first.token);
  await setClock(new Date(startOf() - 30 * 60_000 + 16_000)); // 4 seconds left: too little to scan
  const fresh = await issue();
  expect(fresh.token).not.toBe(first.token);
});

test("someone who is not on the event's list is refused", async () => {
  const late = await createUser("late@test.dev");
  await insertMember(g.group, late, "member"); // joined after approval
  const outsider = await createUser("outsider@test.dev");
  const { token } = await issue();
  await expectRefused(redeem(late, token), "not_expected");
  await expectRefused(redeem(outsider, token), "not_expected");
  expect((await redeem(member, token)).error).toBeNull(); // the code was not spent by the refusals
});

test("an excused member is told so and stays excused", async () => {
  await sql`update public.checkin_sessions set ended_at = public.app_now()`;
  await at(-120);
  const absence = await requestAbsence(member, g.event.id);
  await voteAll(g.users.filter((u) => u.id !== member.id).slice(0, 3), absence.ballot, true);
  await at(-30);
  session = (await start()).data;
  const { token } = await issue();
  const { data, error } = await redeem(member, token);
  expect(error).toBeNull();
  expect(data.result).toBe("excused");
  expect((await attendees(g.event.id))[member.id]).toBe("excused");
  expect((await redeem(second, token)).data.result).toBe("checked_in");
});

test("checking in twice is harmless and spends nothing", async () => {
  await redeem(member, (await issue()).token);
  const next = await issue();
  expect((await redeem(member, next.token)).data.result).toBe("already");
  expect((await redeem(second, next.token)).data.result).toBe("checked_in");
});

test("codes stop working when check-in ends, the event closes, or it is cancelled", async () => {
  const { token } = await issue();
  expect((await g.organizer.client.rpc("end_checkin", { p_session: session })).error).toBeNull();
  await expectRefused(redeem(member, token), "checkin_closed");
  await expectError(g.organizer.client.rpc("issue_checkin_challenge", { p_session: session }), "checkin_closed");

  session = (await start()).data;
  const live = await issue();
  await at(5);
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  await expectRefused(redeem(member, live.token), "checkin_closed");
});

test("an unknown code is refused, and members cannot issue or read codes", async () => {
  await expectRefused(redeem(member, "not-a-code"), "checkin_invalid");
  await expectRefused(redeem(member, `${g.event.id}:000000`), "checkin_invalid");
  await expectError(member.client.rpc("issue_checkin_challenge", { p_session: session }), "forbidden");
  await issue();
  expect((await member.client.from("checkin_challenges").select("*")).data ?? []).toEqual([]);
  expect((await g.organizer.client.from("checkin_challenges").select("*")).data ?? []).toEqual([]);
  expect((await member.client.from("checkin_sessions").select("id")).data).toHaveLength(1);
  const outsider = await createUser("outsider@test.dev");
  expect((await outsider.client.from("checkin_sessions").select("id")).data).toEqual([]);
});

test("after a check-in, closing the event marks those who did not scan as missed, not as unverified", async () => {
  await redeem(member, (await issue()).token);
  await at(5);
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  const list = await attendees(g.event.id);
  expect(list[member.id]).toBe("attended");
  expect(Object.values(list).filter((s) => s === "missed")).toHaveLength(5);
});

test("a check-in where nobody scanned still counts as attendance having been taken", async () => {
  await at(5);
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  expect(new Set(Object.values(await attendees(g.event.id)))).toEqual(new Set(["missed"]));
});

test("the scheduled job ends sessions that ran out, and the event still closes by itself", async () => {
  await setClock(new Date(startOf() + 5 * 3_600_000));
  await runJobs();
  const { data } = await admin.from("checkin_sessions").select("ended_at").eq("id", session).single();
  expect(data!.ended_at).not.toBeNull();
  await setClock(new Date(new Date(g.event.ends_at!).getTime() + 25 * 3_600_000));
  await runJobs();
  expect((await eventRow(g.event.id)).status).toBe("completed");
});

test("my_attendance shows the caller only their own history", async () => {
  await redeem(member, (await issue()).token);
  await at(5);
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  const mine = await member.client.rpc("my_attendance", { p_group: g.group });
  expect(mine.data).toHaveLength(1);
  expect(mine.data[0]).toMatchObject({ event_id: g.event.id, title: "Go-karting", status: "attended", method: "qr" });
  const theirs = await second.client.rpc("my_attendance", { p_group: g.group });
  expect(theirs.data[0]).toMatchObject({ status: "missed" });
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("my_attendance", { p_group: g.group }), "forbidden");
});

test("guessing is cut off: more than ten attempts in a minute are rate limited", async () => {
  // 22 attempts span at most two one-minute windows, so at least one must be refused.
  const outcomes: (string | undefined)[] = [];
  for (let i = 0; i < 22; i++) outcomes.push((await redeem(member, "wrong-code")).error?.message);
  expect(outcomes).toContain("rate_limited");
  expect(outcomes.filter((o) => o === undefined).length).toBeLessThanOrEqual(20);
});

test("codes stop working when the group cancels the event", async () => {
  await sql`update public.checkin_sessions set ended_at = public.app_now()`;
  await at(-50);
  session = (await start()).data;
  const { token } = await issue();
  const { data: ballot } = await g.organizer.client.rpc("request_event_cancel", { p_event: g.event.id });
  await voteAll(g.users.filter((u) => u.id !== g.organizer.id).slice(0, 4), ballot, true);
  expect((await eventRow(g.event.id)).status).toBe("cancelled");
  await expectRefused(redeem(member, token), "checkin_closed");
  await expectError(g.organizer.client.rpc("issue_checkin_challenge", { p_session: session }), "checkin_closed");
});

test("a typed code only works for the event it belongs to", async () => {
  const { short_code } = await issue();
  const [{ id: otherGroup }] = await sql`insert into public.groups (name) values ('Elsewhere') returning id`;
  const [{ id: round }] = await sql`
    insert into public.weekly_rounds (group_id, week_start, starts_at, ends_at, status, proposal_deadline)
    values (${otherGroup}, '2027-01-04', now(), now() + interval '7 days', 'approved', now()) returning id`;
  const [{ id: proposal }] = await sql`
    insert into public.activity_proposals (group_id, round_id, status, title) values (${otherGroup}, ${round}, 'approved', 'Other') returning id`;
  const [{ id: otherEvent }] = await sql`
    insert into public.events (group_id, round_id, proposal_id, title, starts_at) values (${otherGroup}, ${round}, ${proposal}, 'Other', now()) returning id`;
  await expectRefused(redeem(member, `${otherEvent}:${short_code}`), "checkin_invalid");
  await expectRefused(redeem(member, `------------------------------------:${short_code}`), "checkin_invalid");
  expect((await redeem(member, `${g.event.id}:${short_code}`)).data.result).toBe("checked_in");
});

test("an old expired code with the same digits does not shadow the live one", async () => {
  const live = await issue();
  await sql`
    insert into public.checkin_challenges (session_id, token, short_code, issued_at, expires_at)
    values (${session}, 'stale-token', ${live.short_code}, public.app_now() - interval '5 minutes', public.app_now() - interval '4 minutes')`;
  expect((await redeem(member, `${g.event.id}:${live.short_code}`)).data.result).toBe("checked_in");
});
