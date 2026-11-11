import { beforeEach, expect, test } from "vitest";
import { admin, createUser, expectError, type TestUser } from "./helpers";
import {
  advanceClock, afterDeadline, ballot, currentRound, enforceDeadlines, eventOfRound, loopAtWeekZero, monday,
  notificationsOf, proposalRow, propose, roundRow, rounds, runJobsAt, setClock, suspensions, userById, voteAll,
  type Loop, type Round,
} from "./loop";

let g: Loop & { round: Round; organizer: TestUser };
let others: TestUser[];

async function start(n: number) {
  g = await loopAtWeekZero(n);
  others = g.users.filter((u) => u.id !== g.organizer.id);
}

beforeEach(() => start(10));

async function volunteer(user: TestUser, round = g.round.id): Promise<{ request: string; ballot: string }> {
  const { data, error } = await user.client.rpc("request_volunteer", { p_round: round });
  if (error) throw new Error(error.message);
  const { data: row } = await admin.from("volunteer_requests").select("ballot_id").eq("id", data).single();
  return { request: data, ballot: row!.ballot_id };
}

async function requestStatus(id: string): Promise<string> {
  const { data } = await admin.from("volunteer_requests").select("status").eq("id", id).single();
  return data!.status;
}

test("six of ten approve a volunteer: they become this week's organizer", async () => {
  const v = await volunteer(others[0]);
  expect((await ballot(v.ballot)).threshold).toBe(6);
  expect(await notificationsOf(others[1], "volunteer_requested")).toHaveLength(1);
  await voteAll(others.slice(0, 6), v.ballot, true);
  const round = await roundRow(g.round.id);
  expect([round.organizer_id, round.original_organizer_id, round.status]).toEqual(
    [others[0].id, g.organizer.id, "awaiting_proposal"],
  );
  expect(await requestStatus(v.request)).toBe("approved");
  expect(await notificationsOf(others[5], "volunteer_result")).toHaveLength(1);
  // The new organizer can propose; the old one no longer can.
  await expectError(g.organizer.client.rpc("save_proposal_draft", { p_round: g.round.id, p_fields: { title: "x" } }), "forbidden");
  await propose(others[0], g.round.id);
});

test("five of ten is not enough: the original organizer stays", async () => {
  const v = await volunteer(others[0]);
  await voteAll(others.slice(0, 5), v.ballot, true);
  await voteAll(others.slice(5, 9).concat(g.organizer), v.ballot, false);
  expect((await ballot(v.ballot)).status).toBe("failed");
  expect((await roundRow(g.round.id)).organizer_id).toBe(g.organizer.id);
  expect(await requestStatus(v.request)).toBe("rejected");
});

test("the replaced organizer keeps their turn: they are picked later in the same cycle", async () => {
  await start(4);
  const v = await volunteer(others[0]);
  await voteAll(others, v.ballot, true); // 3 of 4
  for (let week = 1; week < 4; week++) await runJobsAt(monday(week, 8, 5));
  const later = (await rounds(g.group)).slice(1).map((r) => r.original_organizer_id);
  expect(new Set(later)).toEqual(new Set([g.organizer.id, others[1].id, others[2].id]));
});

test("a volunteer who already organized this cycle can volunteer again and the cycle is unchanged", async () => {
  await start(4);
  const first = g.organizer;
  // Week 0 goes normally: the first organizer proposes and the group approves.
  const done = await propose(first, g.round.id);
  await voteAll(others, done.ballot, true);
  await runJobsAt(monday(1, 8, 5));
  const second = await currentRound(g.group);
  const secondOrganizer = userById(g, second.organizer_id);
  const v = await volunteer(first, second.id);
  await voteAll(g.users.filter((u) => u.id !== secondOrganizer.id), v.ballot, true);
  expect((await roundRow(second.id)).organizer_id).toBe(first.id);
  for (let week = 2; week < 5; week++) await runJobsAt(monday(week, 8, 5));
  const later = (await rounds(g.group)).slice(2).map((r) => r.original_organizer_id);
  const expected = g.users.filter((u) => u.id !== first.id).map((u) => u.id);
  expect(new Set(later)).toEqual(new Set(expected));
});

test("with two volunteers, the first to reach the threshold wins and the other request is closed", async () => {
  const a = await volunteer(others[0]);
  const b = await volunteer(others[1]);
  await voteAll(others.slice(2, 7), a.ballot, true); // 5 for A
  await voteAll(others.slice(2, 8), b.ballot, true); // 6 for B
  expect((await roundRow(g.round.id)).organizer_id).toBe(others[1].id);
  expect([await requestStatus(a.request), await requestStatus(b.request)]).toEqual(["closed", "approved"]);
  expect((await ballot(a.ballot)).status).toBe("cancelled");
});

test("a volunteer approved while a proposal is in voting cancels that proposal and its ballot", async () => {
  const p = await propose(g.organizer, g.round.id);
  const v = await volunteer(others[0]);
  await voteAll(others.slice(0, 6), v.ballot, true);
  expect((await proposalRow(p.proposal)).status).toBe("cancelled");
  expect((await ballot(p.ballot)).status).toBe("cancelled");
  const round = await roundRow(g.round.id);
  expect([round.status, round.organizer_id]).toEqual(["awaiting_proposal", others[0].id]);
  expect(await eventOfRound(g.round.id)).toBeNull();
});

test("a volunteer vote that passes after the activity was approved changes nothing", async () => {
  const p = await propose(g.organizer, g.round.id);
  const v = await volunteer(others[0]);
  await voteAll(others.slice(1, 7), p.ballot, true);
  await voteAll(others.slice(0, 6), v.ballot, true);
  expect(await requestStatus(v.request)).toBe("closed");
  expect((await eventOfRound(g.round.id)).organizer_id).toBe(g.organizer.id);
  expect((await roundRow(g.round.id)).organizer_id).toBe(g.organizer.id);
});

test("volunteer votes and proposal votes are separate ballots", async () => {
  const p = await propose(g.organizer, g.round.id);
  const v = await volunteer(others[0]);
  expect(v.ballot).not.toBe(p.ballot);
  await voteAll(others.slice(1, 4), v.ballot, true);
  const { data } = await admin.from("ballot_votes").select("user_id").eq("ballot_id", p.ballot);
  expect(data).toEqual([]);
  expect((await ballot(v.ballot)).kind).toBe("volunteer");
});

test("who may volunteer, and when", async () => {
  await expectError(g.organizer.client.rpc("request_volunteer", { p_round: g.round.id }), "already_organizer");
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("request_volunteer", { p_round: g.round.id }), "forbidden");
  await volunteer(others[0]);
  await expectError(others[0].client.rpc("request_volunteer", { p_round: g.round.id }), "already_requested");
  const p = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(1, 7), p.ballot, true);
  await expectError(others[2].client.rpc("request_volunteer", { p_round: g.round.id }), "round_not_open");
});

test("the proposal deadline waits for an open volunteer vote and leaves at least 12 hours after it", async () => {
  await setClock(monday(0, 43)); // Tuesday 19:00
  const v = await volunteer(others[0]);
  await setClock(afterDeadline(0));
  await enforceDeadlines();
  expect(await suspensions(g.group)).toEqual([]);
  await voteAll(others.slice(1, 6), v.ballot, false); // 5 No: fails
  const round = await roundRow(g.round.id);
  const hours = (new Date(round.proposal_deadline).getTime() - afterDeadline(0).getTime()) / 3_600_000;
  expect(Math.round(hours)).toBe(12);
  await enforceDeadlines();
  expect(await suspensions(g.group)).toEqual([]);
  await advanceClock(13);
  await enforceDeadlines();
  expect((await suspensions(g.group)).map((s) => s.user_id)).toEqual([g.organizer.id]);
});

test("a volunteer who takes the week is responsible for it: missing the deadline suspends them", async () => {
  const v = await volunteer(others[0]);
  await voteAll(others.slice(0, 6), v.ballot, true);
  await setClock(afterDeadline(0));
  await enforceDeadlines();
  expect((await suspensions(g.group)).map((s) => s.user_id)).toEqual([others[0].id]);
});

const swap = (to: TestUser) => g.organizer.client.rpc("request_swap", { p_round: g.round.id, p_to: to.id });

test("a swap needs the other member's agreement; declining changes nothing", async () => {
  const { data: id, error } = await swap(others[0]);
  expect(error).toBeNull();
  expect(await notificationsOf(others[0], "swap_requested")).toHaveLength(1);
  expect((await roundRow(g.round.id)).organizer_id).toBe(g.organizer.id);
  expect((await others[0].client.rpc("respond_swap", { p_request: id, p_accept: false })).error).toBeNull();
  expect((await roundRow(g.round.id)).organizer_id).toBe(g.organizer.id);
  const { data } = await admin.from("organizer_swap_requests").select("status").eq("id", id).single();
  expect(data!.status).toBe("declined");
});

test("an accepted swap makes them organizer and returns the first organizer's turn", async () => {
  await start(4);
  const { data: id } = await swap(others[0]);
  expect((await others[0].client.rpc("respond_swap", { p_request: id, p_accept: true })).error).toBeNull();
  expect((await roundRow(g.round.id)).organizer_id).toBe(others[0].id);
  expect(await notificationsOf(others[2], "rotation_changed")).toHaveLength(1);
  for (let week = 1; week < 4; week++) await runJobsAt(monday(week, 8, 5));
  const later = (await rounds(g.group)).slice(1).map((r) => r.original_organizer_id);
  expect(new Set(later)).toEqual(new Set([g.organizer.id, others[1].id, others[2].id]));
});

test("swap rules: only the organizer asks, only the invited member answers, one request at a time", async () => {
  await expectError(others[0].client.rpc("request_swap", { p_round: g.round.id, p_to: others[1].id }), "forbidden");
  await expectError(swap(g.organizer), "invalid_input");
  const outsider = await createUser("outsider@test.dev");
  await expectError(swap(outsider), "not_a_member");
  const { data: id } = await swap(others[0]);
  await expectError(swap(others[1]), "already_requested");
  await expectError(others[1].client.rpc("respond_swap", { p_request: id, p_accept: true }), "forbidden");
  expect((await g.organizer.client.rpc("cancel_swap", { p_request: id })).error).toBeNull();
  await expectError(others[0].client.rpc("respond_swap", { p_request: id, p_accept: true }), "request_closed");
  expect((await swap(others[1])).error).toBeNull();
});

test("an admin override is written to the audit log and notifies the group", async () => {
  const owner = g.users[0];
  const target = others.find((u) => u.id !== owner.id)!;
  await expectError(target.client.rpc("admin_set_organizer", { p_round: g.round.id, p_user: target.id }), "forbidden");
  const { error } = await owner.client.rpc("admin_set_organizer", { p_round: g.round.id, p_user: target.id });
  expect(error).toBeNull();
  expect((await roundRow(g.round.id)).organizer_id).toBe(target.id);
  const { data } = await admin.from("audit_log").select("action").eq("group_id", g.group).eq("action", "rotation.admin_override");
  expect(data).toHaveLength(1);
  const bystander = others.find((u) => u.id !== owner.id && u.id !== target.id)!;
  expect(await notificationsOf(bystander, "rotation_changed")).toHaveLength(1);
});

test("someone appointed by an admin is not penalised for missing the deadline", async () => {
  const owner = g.users[0];
  const target = others.find((u) => u.id !== owner.id)!;
  await owner.client.rpc("admin_set_organizer", { p_round: g.round.id, p_user: target.id });
  await setClock(monday(0, 60)); // well past any deadline
  await enforceDeadlines();
  expect(await suspensions(g.group)).toEqual([]);
  expect((await roundRow(g.round.id)).status).toBe("abandoned");
});
