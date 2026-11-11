import { beforeEach, expect, test } from "vitest";
import { insertMember } from "./fixtures";
import { admin, createUser, expectError, sql } from "./helpers";
import { advanceClock, ballot, groupOf, openTestBallot, suspend, vote, voteAll, type Loop } from "./loop";

let g: Loop;

beforeEach(async () => {
  g = await groupOf(9);
});

test("five Yes votes approve in a nine-person group", async () => {
  const id = await openTestBallot(g.group);
  expect((await ballot(id)).threshold).toBe(5);
  expect(await voteAll(g.users.slice(0, 4), id, true)).toBe("open");
  expect(await voteAll([g.users[4]], id, true)).toBe("passed");
  expect((await ballot(id)).status).toBe("passed");
});

test("four Yes votes do not", async () => {
  const id = await openTestBallot(g.group);
  expect(await voteAll(g.users.slice(0, 4), id, true)).toBe("open");
  expect((await ballot(id)).status).toBe("open");
});

test("abstentions are not Yes: four Yes and no No fails at the deadline", async () => {
  const id = await openTestBallot(g.group);
  await voteAll(g.users.slice(0, 4), id, true);
  await advanceClock(49);
  await sql`select public.evaluate_ballot(${id}::uuid, true)`;
  expect((await ballot(id)).status).toBe("failed");
});

test("a ballot fails early once Yes can no longer reach the threshold", async () => {
  const id = await openTestBallot(g.group);
  expect(await voteAll(g.users.slice(0, 4), id, false)).toBe("open");
  expect(await voteAll([g.users[4]], id, false)).toBe("failed");
});

test("a member can change their vote while voting is open", async () => {
  const id = await openTestBallot(g.group);
  await vote(g.users[0], id, true);
  await vote(g.users[0], id, false);
  const { data } = await admin.from("ballot_votes").select("choice").eq("ballot_id", id);
  expect(data).toEqual([{ choice: false }]);
});

test("voting twice does not add a second vote", async () => {
  const id = await openTestBallot(g.group);
  for (let i = 0; i < 5; i++) await vote(g.users[0], id, true);
  const { data } = await admin.from("ballot_votes").select("user_id").eq("ballot_id", id);
  expect(data).toHaveLength(1);
  expect((await ballot(id)).status).toBe("open");
});

test("a non-member cannot vote", async () => {
  const id = await openTestBallot(g.group);
  const outsider = await createUser("outsider@test.dev");
  await expectError(vote(outsider, id, true), "not_a_voter");
});

test("a member who joined after the ballot opened cannot vote", async () => {
  const id = await openTestBallot(g.group);
  const late = await createUser("late@test.dev");
  await insertMember(g.group, late, "member");
  await expectError(vote(late, id, true), "not_a_voter");
  expect((await ballot(id)).threshold).toBe(5);
});

test("voting after the deadline is refused", async () => {
  const id = await openTestBallot(g.group);
  await advanceClock(49);
  await expectError(vote(g.users[0], id, true), "voting_closed");
});

test("voting on a resolved ballot is refused", async () => {
  const id = await openTestBallot(g.group);
  await voteAll(g.users.slice(0, 5), id, true);
  await expectError(vote(g.users[5], id, true), "voting_closed");
  await expectError(vote(g.users[0], id, false), "voting_closed");
});

test("suspended members are left out of the snapshot and cannot vote", async () => {
  await suspend(g.group, g.users[7]);
  await suspend(g.group, g.users[8]);
  const id = await openTestBallot(g.group);
  const { data } = await admin.from("ballot_voters").select("user_id").eq("ballot_id", id);
  expect(data).toHaveLength(7);
  expect((await ballot(id)).threshold).toBe(4);
  await expectError(vote(g.users[8], id, true), "not_a_voter");
});

test("a member suspended after the ballot opened cannot vote on it", async () => {
  const id = await openTestBallot(g.group);
  await suspend(g.group, g.users[3]);
  await expectError(vote(g.users[3], id, true), "suspended");
});

test("a suspension that has run out no longer excludes the member", async () => {
  await suspend(g.group, g.users[8], 7);
  await advanceClock(7 * 24 + 1);
  const id = await openTestBallot(g.group);
  expect((await ballot(id)).threshold).toBe(5);
  expect((await vote(g.users[8], id, true)).error).toBeNull();
});

test("the excluded user is not a voter", async () => {
  const id = await openTestBallot(g.group, { kind: "absence", exclude: g.users[2].id });
  expect((await ballot(id)).threshold).toBe(5); // 8 voters
  await expectError(vote(g.users[2], id, true), "not_a_voter");
});

test("an empty snapshot fails immediately", async () => {
  const two = await groupOf(2);
  await suspend(two.group, two.users[1]);
  const id = await openTestBallot(two.group, { kind: "absence", exclude: two.users[0].id });
  expect((await ballot(id)).status).toBe("failed");
});

test("the threshold for 1, 2, 3 and 10 voters is 1, 2, 2 and 6", async () => {
  for (const [members, expected] of [[1, 1], [2, 2], [3, 2], [10, 6]]) {
    const group = await groupOf(members);
    expect((await ballot(await openTestBallot(group.group))).threshold, `${members} voters`).toBe(expected);
  }
});

test("clients cannot write ballots or votes directly, or call the internal functions", async () => {
  const id = await openTestBallot(g.group);
  const me = g.users[0];
  expect((await me.client.from("ballot_votes").insert({ ballot_id: id, user_id: me.id, choice: true })).error).not.toBeNull();
  expect((await me.client.from("ballots").update({ status: "passed" }).eq("id", id).select()).data ?? []).toEqual([]);
  expect((await me.client.from("app_clock").select("*")).data ?? []).toEqual([]);
  const internal: [string, Record<string, unknown>][] = [
    ["open_ballot", { p_group: g.group, p_kind: "proposal", p_subject: id, p_closes_at: new Date().toISOString() }],
    ["evaluate_ballot", { p_ballot: id, p_final: true }],
    ["apply_ballot_outcome", { p_ballot: id }],
    ["cancel_ballot", { p_ballot: id }],
    ["drop_voter", { p_group: g.group, p_user: g.users[1].id }],
  ];
  for (const [name, args] of internal) {
    expect((await me.client.rpc(name, args)).error, name).not.toBeNull();
  }
  expect((await ballot(id)).status).toBe("open");
});

test("members of another group cannot read or vote on the ballot", async () => {
  const id = await openTestBallot(g.group);
  const outsider = await createUser("other@test.dev");
  expect((await outsider.client.from("ballots").select("id").eq("id", id)).data).toEqual([]);
  expect((await outsider.client.from("ballot_votes").select("*").eq("ballot_id", id)).data).toEqual([]);
  expect((await g.users[1].client.from("ballots").select("id").eq("id", id)).data).toHaveLength(1);
});

test("dropping a voter recomputes the threshold and resolves the ballot if Yes now reaches it", async () => {
  const id = await openTestBallot(g.group);
  await voteAll(g.users.slice(0, 4), id, true); // 4 of 9, threshold 5
  await sql`select public.drop_voter(${g.group}::uuid, ${g.users[8].id}::uuid)`; // 8 voters, threshold 5
  expect((await ballot(id)).status).toBe("open");
  await sql`select public.drop_voter(${g.group}::uuid, ${g.users[7].id}::uuid)`; // 7 voters, threshold 4
  expect((await ballot(id)).status).toBe("passed");
});
