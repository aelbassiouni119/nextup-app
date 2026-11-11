import { expect, test } from "vitest";
import { insertMember } from "./fixtures";
import { admin, createUser, sql, type TestUser } from "./helpers";
import {
  afterDeadline, attendees, ballot, eventOfRound, loopAtWeekZero, loopWithEvent, monday, notificationsOf, propose,
  requestAbsence, roundRow, rounds, runJobs, runJobsAt, setClock, suspensions, voteAll,
} from "./loop";

/** Makes sure `user` is not the group owner, so they are free to leave. */
async function freeToLeave(g: { group: string; users: TestUser[] }, user: TestUser) {
  if (user.id !== g.users[0].id) return;
  const heir = g.users.find((u) => u.id !== user.id)!;
  const { error } = await user.client.rpc("transfer_ownership", { p_group: g.group, p_new_owner: heir.id });
  if (error) throw new Error(error.message);
}

async function leave(g: { group: string; users: TestUser[] }, user: TestUser) {
  await freeToLeave(g, user);
  const { error } = await user.client.rpc("leave_group", { p_group: g.group });
  if (error) throw new Error(error.message);
}

test("a voter who leaves drops out of the snapshot; the ballot resolves once Yes reaches the smaller threshold", async () => {
  const g = await loopAtWeekZero(9);
  const others = g.users.filter((u) => u.id !== g.organizer.id);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 4), ballotId, true); // 4 of 9, threshold 5
  await leave(g, others[7]); // 8 voters, threshold 5
  expect((await ballot(ballotId)).status).toBe("open");
  expect((await ballot(ballotId)).threshold).toBe(5);
  await leave(g, others[6]); // 7 voters, threshold 4
  expect((await ballot(ballotId)).status).toBe("passed");
  const event = await eventOfRound(g.round.id);
  expect(Object.keys(await attendees(event.id))).toHaveLength(7);
});

test("a removed member's vote is discarded", async () => {
  const g = await loopAtWeekZero(9);
  const others = g.users.filter((u) => u.id !== g.organizer.id && u.id !== g.users[0].id);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 3), ballotId, true);
  const removed = await g.users[0].client.rpc("remove_member", { p_group: g.group, p_user: others[0].id });
  expect(removed.error).toBeNull();
  const { data } = await admin.from("ballot_votes").select("user_id").eq("ballot_id", ballotId);
  expect(data!.map((v) => v.user_id)).not.toContain(others[0].id);
  expect(data).toHaveLength(2);
});

test("the organizer leaving during their week opens it for volunteers; nobody is suspended", async () => {
  const g = await loopAtWeekZero(5);
  const bystander = g.users.find((u) => u.id !== g.organizer.id)!;
  const { ballot: ballotId, proposal } = await propose(g.organizer, g.round.id);
  await leave(g, g.organizer);
  const round = await roundRow(g.round.id);
  expect([round.status, round.organizer_id]).toEqual(["abandoned", null]);
  expect((await ballot(ballotId)).status).toBe("cancelled");
  const { data } = await admin.from("activity_proposals").select("status").eq("id", proposal).single();
  expect(data!.status).toBe("cancelled");
  expect(await suspensions(g.group)).toEqual([]);
  expect(await notificationsOf(bystander, "week_open")).toHaveLength(1);
  expect((await bystander.client.rpc("claim_round", { p_round: g.round.id })).error).toBeNull();
});

test("a member who leaves is no longer expected at upcoming events, and their open requests are closed", async () => {
  const g = await loopWithEvent(6);
  const leaver = g.others.find((u) => u.id !== g.users[0].id)!;
  const absence = await requestAbsence(leaver, g.event.id);
  await leave(g, leaver);
  expect(await attendees(g.event.id)).not.toHaveProperty(leaver.id);
  expect((await ballot(absence.ballot)).status).toBe("cancelled");
  const { data } = await admin.from("absence_requests").select("status").eq("id", absence.request).single();
  expect(data!.status).toBe("void");
});

test("a member who leaves keeps their record at events that are already over", async () => {
  const g = await loopWithEvent(6);
  const leaver = g.others.find((u) => u.id !== g.users[0].id)!;
  await setClock(new Date(new Date(g.event.starts_at).getTime() + 60_000));
  await g.organizer.client.rpc("mark_attendance", { p_event: g.event.id, p_user: leaver.id, p_status: "attended" });
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  await leave(g, leaver);
  expect((await attendees(g.event.id))[leaver.id]).toBe("attended");
});

test("a member who joins after approval is not expected at that event", async () => {
  const g = await loopWithEvent(4);
  const late = await createUser("late@test.dev");
  await insertMember(g.group, late, "member");
  expect(await attendees(g.event.id)).not.toHaveProperty(late.id);
});

test("running the jobs twice at the same moment changes nothing the second time", async () => {
  const g = await loopAtWeekZero(4);
  await setClock(afterDeadline(0));
  const [first] = await sql`select public.run_due_jobs() as result`;
  expect(first.result.enforce_proposal_deadlines).toBe(1);
  const before = await sql`select (select count(*) from public.notifications) as n, (select count(*) from public.member_suspensions) as s`;
  const [second] = await sql`select public.run_due_jobs() as result`;
  expect(Object.values(second.result).every((count) => count === 0)).toBe(true);
  const after = await sql`select (select count(*) from public.notifications) as n, (select count(*) from public.member_suspensions) as s`;
  expect(after[0]).toEqual(before[0]);
  expect(await rounds(g.group)).toHaveLength(1);
});

test("the organizer is reminded once, six hours before the proposal deadline", async () => {
  const g = await loopAtWeekZero(4);
  await runJobsAt(monday(0, 37)); // Tuesday 13:00: seven hours to go
  expect(await notificationsOf(g.organizer, "proposal_deadline_soon")).toEqual([]);
  await runJobsAt(monday(0, 38, 5)); // Tuesday 14:05
  await runJobsAt(monday(0, 39));
  expect(await notificationsOf(g.organizer, "proposal_deadline_soon")).toHaveLength(1);
  const bystander = g.users.find((u) => u.id !== g.organizer.id)!;
  expect(await notificationsOf(bystander, "proposal_deadline_soon")).toEqual([]);
});

test("members who have not voted are reminded once, twelve hours before a vote closes", async () => {
  const g = await loopAtWeekZero(6);
  const others = g.users.filter((u) => u.id !== g.organizer.id);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll([others[0]], ballotId, true);
  const closes = new Date((await ballot(ballotId)).closes_at).getTime();
  await runJobsAt(new Date(closes - 13 * 3_600_000));
  expect(await notificationsOf(others[1], "vote_reminder")).toEqual([]);
  await runJobsAt(new Date(closes - 11 * 3_600_000));
  await runJobs();
  expect(await notificationsOf(others[1], "vote_reminder")).toHaveLength(1);
  expect(await notificationsOf(others[0], "vote_reminder")).toEqual([]);
});

test("expected members are reminded 24 hours and 2 hours before the event; excused members are not", async () => {
  const g = await loopWithEvent(6);
  const excused = g.others.find((u) => u.id !== g.users[0].id)!;
  const absence = await requestAbsence(excused, g.event.id);
  await voteAll(g.users.filter((u) => u.id !== excused.id).slice(0, 3), absence.ballot, true);
  const start = new Date(g.event.starts_at).getTime();
  const expected = g.others.find((u) => u.id !== excused.id)!;

  await runJobsAt(new Date(start - 25 * 3_600_000));
  expect(await notificationsOf(expected, "event_reminder")).toEqual([]);
  await runJobsAt(new Date(start - 23 * 3_600_000));
  await runJobs();
  expect(await notificationsOf(expected, "event_reminder")).toHaveLength(1);
  await runJobsAt(new Date(start - 1.5 * 3_600_000));
  await runJobs();
  expect(await notificationsOf(expected, "event_reminder")).toHaveLength(2);
  expect(await notificationsOf(excused, "event_reminder")).toEqual([]);
});

test("one failing step is logged and the other steps still run", async () => {
  const g = await loopAtWeekZero(4);
  await sql.unsafe(`alter function public.close_ended_weeks(uuid) rename to close_ended_weeks_real`);
  await sql.unsafe(
    `create function public.close_ended_weeks(p_group uuid default null) returns int language plpgsql as $$ begin raise exception 'boom'; end $$`,
  );
  try {
    await setClock(monday(1, 8, 5));
    const [{ result }] = await sql`select public.run_due_jobs() as result`;
    expect(result.failures).toBe(1);
    expect(result.start_due_rounds).toBe(1);
  } finally {
    await sql.unsafe(`drop function public.close_ended_weeks(uuid)`);
    await sql.unsafe(`alter function public.close_ended_weeks_real(uuid) rename to close_ended_weeks`);
  }
  const failures = await sql`select step, message from public.job_failures`;
  expect(failures).toHaveLength(1);
  expect(failures[0].step).toBe("close_ended_weeks");
  expect(failures[0].message).toContain("boom");
  expect(await rounds(g.group)).toHaveLength(2);
});

test("clients cannot run the jobs or read the failure log", async () => {
  const g = await loopAtWeekZero(3);
  expect((await g.users[0].client.rpc("run_due_jobs")).error).not.toBeNull();
  expect((await g.users[0].client.rpc("send_due_reminders")).error).not.toBeNull();
  expect((await g.users[0].client.from("job_failures").select("*")).data ?? []).toEqual([]);
});

test("the job is scheduled every five minutes", async () => {
  const jobs = await sql`select schedule, command from cron.job where jobname = 'next-up-jobs'`;
  expect(jobs).toHaveLength(1);
  expect(jobs[0].schedule).toBe("*/5 * * * *");
  expect(jobs[0].command).toContain("run_due_jobs");
});

test("a month left completely alone: one organizer per week, no repeats, each missed week recorded", async () => {
  const g = await loopAtWeekZero(4);
  for (let week = 0; week < 4; week++) {
    await runJobsAt(afterDeadline(week));
    await runJobsAt(monday(week + 1, 8, 5));
  }
  const all = await rounds(g.group);
  expect(all).toHaveLength(5);
  const firstFour = all.slice(0, 4);
  expect(new Set(firstFour.map((r) => r.original_organizer_id)).size).toBe(4);
  expect(firstFour.map((r) => [r.status, r.miss_reason])).toEqual(Array(4).fill(["missed", "organizer_failed"]));
  expect(await suspensions(g.group)).toHaveLength(4);
  expect(await sql`select 1 from public.job_failures`).toHaveLength(0);
});
