/**
 * Regression tests for the Phase 2 review: ways the accountability rule could be dodged or
 * misapplied, and states that nothing would ever move on from.
 */
import { expect, test } from "vitest";
import { insertGroup, insertMember } from "./fixtures";
import { admin, createUser, expectError, sql, type TestUser } from "./helpers";
import {
  advanceClock, afterDeadline, ballot, currentRound, groupOf, loopAtWeekZero, monday, notificationsOf, proposalRow,
  propose, roundRow, rounds, runJobs, runJobsAt, saveDraft, goKarting, setClock, startLoop, suspend, suspensions,
  voteAll,
} from "./loop";

const others = (g: { users: TestUser[]; organizer: TestUser }) => g.users.filter((u) => u.id !== g.organizer.id);
const swap = (g: { organizer: TestUser; round: { id: string } }, to: TestUser) =>
  g.organizer.client.rpc("request_swap", { p_round: g.round.id, p_to: to.id });
const swapStatus = async (id: string) =>
  (await admin.from("organizer_swap_requests").select("status").eq("id", id).single()).data!.status;

// --- Critical 1: swaps must not freeze a week or dodge the penalty ---------------------------

test("a swap request nobody answers expires after 24 hours, and the deadline then applies", async () => {
  const g = await loopAtWeekZero(5);
  await setClock(monday(0, 43)); // Tuesday 19:00, an hour before the deadline
  const { data: id } = await swap(g, others(g)[0]);

  await runJobsAt(monday(0, 66)); // Wednesday 18:00: still within 24 hours, deadline paused
  expect(await swapStatus(id)).toBe("pending");
  expect(await suspensions(g.group)).toEqual([]);

  await runJobsAt(monday(0, 67, 5)); // Wednesday 19:05: expired
  expect(await swapStatus(id)).toBe("declined");
  expect(await suspensions(g.group)).toEqual([]); // 12 hours of grace after the answer

  await runJobsAt(monday(0, 80)); // Thursday 08:00
  expect((await suspensions(g.group)).map((s) => s.user_id)).toEqual([g.organizer.id]);
  expect((await roundRow(g.round.id)).status).toBe("abandoned");
});

test("asking and withdrawing again and again does not keep extending the deadline", async () => {
  const g = await loopAtWeekZero(5);
  await setClock(monday(0, 43)); // Tuesday 19:00
  const first = await swap(g, others(g)[0]);
  await g.organizer.client.rpc("cancel_swap", { p_request: first.data });
  const afterFirst = (await roundRow(g.round.id)).proposal_deadline;
  // Wednesday 07:00, give or take the milliseconds the test clock drifts.
  expect(Math.abs(new Date(afterFirst).getTime() - monday(0, 55).getTime())).toBeLessThan(2000);

  await setClock(monday(0, 54)); // Wednesday 06:00
  const second = await swap(g, others(g)[1]);
  await g.organizer.client.rpc("cancel_swap", { p_request: second.data });
  expect((await roundRow(g.round.id)).proposal_deadline).toBe(afterFirst);
});

test("an organizer can ask at most three people to swap in one week", async () => {
  const g = await loopAtWeekZero(6);
  for (const target of others(g).slice(0, 3)) {
    const { data, error } = await swap(g, target);
    expect(error).toBeNull();
    await g.organizer.client.rpc("cancel_swap", { p_request: data });
  }
  await expectError(swap(g, others(g)[3]), "too_many_requests");
});

test("a swap cannot be requested once the proposal deadline has passed", async () => {
  const g = await loopAtWeekZero(5);
  await setClock(afterDeadline(0)); // the job has not run yet
  await expectError(swap(g, others(g)[0]), "round_not_open");
});

test("a pending swap does not carry a rejected organizer to the end of the week without the penalty", async () => {
  const g = await loopAtWeekZero(5);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others(g).slice(0, 3), ballotId, false); // rejected: 24 hours to resubmit
  await advanceClock(20);
  await swap(g, others(g)[0]); // never answered
  await runJobsAt(monday(1, 8, 5)); // next Monday
  const round = await roundRow(g.round.id);
  expect(round.status).toBe("missed");
  expect((await suspensions(g.group)).map((s) => s.user_id)).toEqual([g.organizer.id]);
});

// --- Critical 2: nobody is suspended minutes after being picked ------------------------------

test("a round discovered late gives its organizer at least 12 hours", async () => {
  const g = await groupOf(4);
  await setClock(monday(-1, 12));
  await startLoop(g);
  await runJobsAt(monday(0, 62)); // the job first runs on Wednesday 14:00, after Tuesday's deadline
  const round = await currentRound(g.group);
  const hours = (new Date(round.proposal_deadline).getTime() - monday(0, 62).getTime()) / 3_600_000;
  expect(Math.round(hours)).toBe(12);
  await runJobs();
  await runJobsAt(monday(0, 63));
  expect(await suspensions(g.group)).toEqual([]);
  expect((await roundRow(round.id)).status).toBe("awaiting_proposal");
});

test("changing the week's start day mid-week creates no second round that week and suspends nobody", async () => {
  const g = await loopAtWeekZero(4);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others(g), ballotId, true); // week 0 is settled

  await setClock(monday(0, 36)); // Tuesday noon
  const change = await g.users[0].client.rpc("update_loop_settings", {
    p_group: g.group,
    p_fields: { week_start_dow: 4, week_start_time: "08:00", proposal_deadline_hours: 36, voting_hours: 48, resubmit_hours: 24, suspension_days: 7 },
  });
  expect(change.error).toBeNull();

  await runJobs(); // "this week" now claims to have started last Thursday
  await runJobsAt("2027-01-07T07:05:00Z"); // Thursday of the same week
  await runJobsAt("2027-01-08T19:30:00Z");
  expect(await rounds(g.group)).toHaveLength(1);
  expect(await suspensions(g.group)).toEqual([]);

  await runJobsAt("2027-01-14T07:05:00Z"); // the first Thursday after the old week has ended
  const all = await rounds(g.group);
  expect(all.map((r) => r.week_start)).toEqual(["2027-01-04", "2027-01-14"]);
  expect(await suspensions(g.group)).toEqual([]);
});

test("changing the start day drops skips that no longer fall on a week start", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  await setClock(monday(0, 9));
  await g.users[0].client.rpc("skip_week", { p_group: g.group, p_week_start: "2027-01-11" });
  await g.users[0].client.rpc("update_loop_settings", {
    p_group: g.group,
    p_fields: { week_start_dow: 4, week_start_time: "08:00", proposal_deadline_hours: 36, voting_hours: 48, resubmit_hours: 24, suspension_days: 7 },
  });
  expect((await admin.from("skipped_weeks").select("week_start").eq("group_id", g.group)).data).toEqual([]);
});

// --- Important: states nothing moved on from ---------------------------------------------------

test("a proposal nobody is eligible to vote on is rejected at once instead of hanging in voting", async () => {
  const g = await loopAtWeekZero(3);
  for (const user of g.users) await suspend(g.group, user);
  const draft = await saveDraft(g.organizer, g.round.id, await goKarting());
  const submitted = await g.organizer.client.rpc("submit_proposal", { p_proposal: draft.data });
  expect(submitted.error).toBeNull();
  expect((await ballot(submitted.data)).status).toBe("failed");
  expect((await proposalRow(draft.data)).status).toBe("rejected");
  expect((await roundRow(g.round.id)).status).toBe("awaiting_proposal");
});

test("a vote reminder for last week's idea links to that week, not to the newest one", async () => {
  const g = await loopAtWeekZero(5);
  await sql`update public.weekly_rounds set proposal_deadline = ends_at where id = ${g.round.id}`;
  await setClock(monday(1, -14)); // Sunday 10:00
  await propose(g.organizer, g.round.id);
  await runJobsAt(monday(1, 27)); // Tuesday 03:00: a new week exists, the old vote closes in 7 hours
  expect(await rounds(g.group)).toHaveLength(2);
  const reminders = await notificationsOf(others(g)[0], "vote_reminder");
  expect(reminders.map((n) => n.link)).toEqual([`/g/${g.group}/week?round=${g.round.id}`]);
});

test("a member who leaves cannot tip their own takeover request over the line", async () => {
  const g = await loopAtWeekZero(4);
  const volunteer = others(g).find((u) => u.id !== g.users[0].id)!;
  const real = await propose(g.organizer, g.round.id);
  const { data: request } = await volunteer.client.rpc("request_volunteer", { p_round: g.round.id });
  const { data: row } = await admin.from("volunteer_requests").select("ballot_id").eq("id", request).single();
  await voteAll(g.users.filter((u) => u.id !== volunteer.id).slice(0, 2), row!.ballot_id, true); // 2 of 4, needs 3

  expect((await volunteer.client.rpc("leave_group", { p_group: g.group })).error).toBeNull(); // 3 voters: 2 would be enough

  const round = await roundRow(g.round.id);
  expect([round.organizer_id, round.status]).toEqual([g.organizer.id, "voting"]);
  expect((await proposalRow(real.proposal)).status).toBe("voting");
  expect((await ballot(row!.ballot_id)).status).toBe("cancelled");
});

test("an organizer who leaves cannot get their own proposal approved by leaving", async () => {
  const g = await loopAtWeekZero(4);
  if (g.organizer.id === g.users[0].id) {
    await g.organizer.client.rpc("transfer_ownership", { p_group: g.group, p_new_owner: others(g)[0].id });
  }
  const { proposal, ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others(g).slice(0, 2), ballotId, true); // 2 of 4, needs 3
  expect((await g.organizer.client.rpc("leave_group", { p_group: g.group })).error).toBeNull();
  expect((await proposalRow(proposal)).status).toBe("cancelled");
  expect((await admin.from("events").select("id").eq("round_id", g.round.id)).data).toEqual([]);
  expect((await roundRow(g.round.id)).status).toBe("abandoned");
});

test("an admin cannot appoint the current organizer to make them immune", async () => {
  const g = await loopAtWeekZero(4);
  await expectError(
    g.users[0].client.rpc("admin_set_organizer", { p_round: g.round.id, p_user: g.organizer.id }),
    "invalid_input",
  );
});

test("a failure in one group's work does not stop the same step for another group", async () => {
  const a = await loopAtWeekZero(3);
  const bUsers = await Promise.all(["x1@test.dev", "x2@test.dev", "x3@test.dev"].map(createUser));
  const bGroup = await insertGroup("Second Group", bUsers[0]);
  for (const user of bUsers.slice(1)) await insertMember(bGroup, user, "member");
  await sql`update public.groups set loop_started_at = (select loop_started_at from public.groups where id = ${a.group}) where id = ${bGroup}`;
  await runJobs(); // group B gets its week-0 round

  await sql.unsafe(`alter function public.enforce_proposal_deadlines(uuid) rename to enforce_real`);
  await sql.unsafe(`
    create function public.enforce_proposal_deadlines(p_group uuid default null) returns int
    language plpgsql as $$
    begin
      if p_group = '${a.group}' then raise exception 'boom in group A'; end if;
      return public.enforce_real(p_group);
    end $$`);
  try {
    await setClock(afterDeadline(0));
    const [{ result }] = await sql`select public.run_due_jobs() as result`;
    expect(result.failures).toBe(1);
  } finally {
    await sql.unsafe(`drop function public.enforce_proposal_deadlines(uuid)`);
    await sql.unsafe(`alter function public.enforce_real(uuid) rename to enforce_proposal_deadlines`);
  }
  expect(await suspensions(a.group)).toEqual([]);
  expect(await suspensions(bGroup)).toHaveLength(1);
  const failures = await sql`select step, message from public.job_failures`;
  expect(failures).toHaveLength(1);
  expect(failures[0].message).toContain("boom in group A");
});
