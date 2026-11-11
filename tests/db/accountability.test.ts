import { beforeEach, expect, test } from "vitest";
import { admin, createUser, expectError, sql, type TestUser } from "./helpers";
import {
  advanceClock, afterDeadline, ballot, closeWeeks, enforceDeadlines, loopAtWeekZero, monday, notificationsOf,
  openTestBallot, propose, roundRow, rounds, runJobsAt, setClock, statsFor, suspensions, vote, voteAll,
  type Loop, type Round,
} from "./loop";

let g: Loop & { round: Round; organizer: TestUser };
let others: TestUser[];

async function start(n: number) {
  g = await loopAtWeekZero(n);
  others = g.users.filter((u) => u.id !== g.organizer.id);
}

beforeEach(() => start(9));

const claim = (user: TestUser, round = g.round.id) => user.client.rpc("claim_round", { p_round: round });

async function failOrganizer() {
  await setClock(afterDeadline(0));
  await enforceDeadlines();
}

test("nothing happens before the deadline", async () => {
  await setClock(monday(0, 43, 55)); // Tuesday 19:55
  await enforceDeadlines();
  expect(await suspensions(g.group)).toEqual([]);
  expect((await roundRow(g.round.id)).status).toBe("awaiting_proposal");
});

test("missing the proposal deadline suspends the organizer for 7 days and opens the week", async () => {
  await failOrganizer();
  const [suspension] = await suspensions(g.group);
  expect([suspension.user_id, suspension.reason]).toEqual([g.organizer.id, "missed_proposal"]);
  const days = (new Date(suspension.ends_at).getTime() - new Date(suspension.starts_at).getTime()) / 86_400_000;
  expect(days).toBe(7);
  const round = await roundRow(g.round.id);
  expect([round.status, round.organizer_id]).toEqual(["abandoned", null]);
  expect(await notificationsOf(g.organizer, "suspended")).toHaveLength(1);
  expect(await notificationsOf(others[0], "week_open")).toHaveLength(1);
});

test("enforcing twice suspends once", async () => {
  await failOrganizer();
  await enforceDeadlines();
  expect(await suspensions(g.group)).toHaveLength(1);
});

test("a group set to 14 days suspends for 14", async () => {
  await admin.from("groups").update({ suspension_days: 14 }).eq("id", g.group);
  await failOrganizer();
  const [suspension] = await suspensions(g.group);
  expect((new Date(suspension.ends_at).getTime() - new Date(suspension.starts_at).getTime()) / 86_400_000).toBe(14);
});

test("the missed deadline shows in every member's view of the stats", async () => {
  await failOrganizer();
  const stats = await statsFor(others[3], g.group);
  expect(Object.keys(stats)).toHaveLength(9);
  expect(stats[g.organizer.id].proposals_missed).toBe(1);
  expect(stats[g.organizer.id].suspended_until).not.toBeNull();
  expect(stats[others[0].id].proposals_missed).toBe(0);
  expect(stats[others[0].id].suspended_until).toBeNull();
});

test("a suspended member cannot vote and is not counted: 9 members, 8 voters, threshold 5", async () => {
  await failOrganizer();
  const id = await openTestBallot(g.group);
  expect((await ballot(id)).threshold).toBe(5);
  await expectError(vote(g.organizer, id, true), "not_a_voter");
});

test("a suspension starting mid-vote removes the member from open ballots", async () => {
  const id = await openTestBallot(g.group);
  await vote(g.organizer, id, true);
  await failOrganizer();
  expect((await ballot(id)).threshold).toBe(5); // 8 voters now
  expect((await admin.from("ballot_votes").select("user_id").eq("ballot_id", id)).data).toEqual([]);
});

test("the suspension ends by itself: after 7 days they are in the next snapshot", async () => {
  await failOrganizer();
  await advanceClock(7 * 24 + 1);
  const id = await openTestBallot(g.group);
  expect((await ballot(id)).threshold).toBe(5); // 9 voters
  expect((await vote(g.organizer, id, true)).error).toBeNull();
  expect((await statsFor(others[0], g.group))[g.organizer.id].suspended_until).toBeNull();
});

test("missing the 24-hour resubmission deadline after a rejection is penalised the same way", async () => {
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 5), ballotId, false);
  await advanceClock(23);
  await enforceDeadlines();
  expect(await suspensions(g.group)).toEqual([]);
  await advanceClock(2);
  await enforceDeadlines();
  expect((await suspensions(g.group)).map((s) => s.user_id)).toEqual([g.organizer.id]);
  expect((await roundRow(g.round.id)).status).toBe("abandoned");
});

test("anyone can claim an abandoned week; the second claimer is refused", async () => {
  await failOrganizer();
  const [first, second] = await Promise.all([claim(others[0]), claim(others[1])]);
  const errors = [first.error?.message, second.error?.message].filter(Boolean);
  expect(errors).toEqual(["round_not_open"]);
  const round = await roundRow(g.round.id);
  expect(round.status).toBe("awaiting_proposal");
  expect(round.claimed).toBe(true);
  expect([others[0].id, others[1].id]).toContain(round.organizer_id);
  const hours = (new Date(round.proposal_deadline).getTime() - afterDeadline(0).getTime()) / 3_600_000;
  expect(Math.round(hours)).toBe(24);
});

test("a week that is not open cannot be claimed, and outsiders cannot claim", async () => {
  await expectError(claim(others[0]), "round_not_open");
  await failOrganizer();
  const outsider = await createUser("outsider@test.dev");
  await expectError(claim(outsider), "forbidden");
});

test("a claimer can propose, and the approved event is theirs", async () => {
  await failOrganizer();
  await claim(others[0]);
  const { ballot: ballotId } = await propose(others[0], g.round.id);
  await voteAll(others.slice(0, 5), ballotId, true); // 8 voters (organizer suspended): threshold 5
  const { data } = await admin.from("events").select("organizer_id").eq("round_id", g.round.id).single();
  expect(data!.organizer_id).toBe(others[0].id);
});

test("a claimer who misses their 24 hours is not suspended and the week reopens", async () => {
  await failOrganizer();
  await claim(others[0]);
  await advanceClock(25);
  await enforceDeadlines();
  expect((await suspensions(g.group)).map((s) => s.user_id)).toEqual([g.organizer.id]);
  const round = await roundRow(g.round.id);
  expect([round.status, round.organizer_id, round.claimed]).toEqual(["abandoned", null, false]);
});

test("a suspended member can still claim a week", async () => {
  await failOrganizer();
  expect((await claim(g.organizer)).error).toBeNull();
  expect((await roundRow(g.round.id)).organizer_id).toBe(g.organizer.id);
});

test("a week nobody takes is recorded as missed when it ends", async () => {
  await failOrganizer();
  await setClock(monday(1, 8, 1));
  await closeWeeks();
  const round = await roundRow(g.round.id);
  expect([round.status, round.miss_reason]).toEqual(["missed", "organizer_failed"]);
  expect(await notificationsOf(others[0], "week_missed")).toHaveLength(1);
  await expectError(claim(others[0]), "round_not_open");
});

test("the failed organizer's turn stays used: they are not picked again in this cycle", async () => {
  await start(4);
  await failOrganizer();
  for (let week = 1; week < 4; week++) await runJobsAt(monday(week, 8, 5));
  const organizers = (await rounds(g.group)).map((r) => r.original_organizer_id);
  expect(new Set(organizers).size).toBe(4);
});

test("a claimer who had not organized yet uses up their turn", async () => {
  await start(4);
  await failOrganizer();
  await claim(others[0]);
  for (let week = 1; week < 3; week++) await runJobsAt(monday(week, 8, 5));
  const later = (await rounds(g.group)).slice(1).map((r) => r.original_organizer_id);
  expect(later).not.toContain(others[0].id);
  expect(later).not.toContain(g.organizer.id);
  expect(new Set(later).size).toBe(2);
});

test("an organizer who met every deadline but kept getting rejected is not suspended when the week ends", async () => {
  await sql`update public.weekly_rounds set proposal_deadline = ends_at where id = ${g.round.id}`;
  await setClock(monday(1, -14)); // Sunday 10:00
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 5), ballotId, false);
  await setClock(monday(1, 8, 1)); // the resubmission deadline (Monday 10:00) has not passed
  await enforceDeadlines();
  await closeWeeks();
  const round = await roundRow(g.round.id);
  expect([round.status, round.miss_reason]).toEqual(["missed", "all_rejected"]);
  expect(await suspensions(g.group)).toEqual([]);
});

test("a week still in voting when it ends is left to its ballot", async () => {
  await sql`update public.weekly_rounds set proposal_deadline = ends_at where id = ${g.round.id}`;
  await setClock(monday(1, -14));
  await propose(g.organizer, g.round.id);
  await setClock(monday(1, 8, 1));
  await closeWeeks();
  expect((await roundRow(g.round.id)).status).toBe("voting");
});

test("stats are refused to non-members, and internal functions to everyone", async () => {
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("group_member_stats", { p_group: g.group }), "forbidden");
  for (const name of ["enforce_proposal_deadlines", "close_ended_weeks"]) {
    expect((await others[0].client.rpc(name)).error, name).not.toBeNull();
  }
});
