import { beforeEach, expect, test } from "vitest";
import { admin, createUser, expectError, sql } from "./helpers";
import {
  advanceClock, attendees, ballot, eventOfRound, goKarting, loopAtWeekZero, notificationsOf, proposalRow,
  propose, roundRow, runJobs, saveDraft, suspend, vote, voteAll, type Loop, type Round,
} from "./loop";
import type { TestUser } from "./helpers";

let g: Loop & { round: Round; organizer: TestUser };
let others: TestUser[];

beforeEach(async () => {
  g = await loopAtWeekZero(10);
  others = g.users.filter((u) => u.id !== g.organizer.id);
});

test("only this week's organizer can save or submit a proposal", async () => {
  await expectError(saveDraft(others[0], g.round.id, await goKarting()), "forbidden");
  const draft = await saveDraft(g.organizer, g.round.id, await goKarting());
  await expectError(others[0].client.rpc("submit_proposal", { p_proposal: draft.data }), "forbidden");
});

test("a draft with only a title saves, comes back on the next save, and cannot be submitted without a date", async () => {
  const first = await saveDraft(g.organizer, g.round.id, { title: "Bowling" });
  expect(first.error).toBeNull();
  const second = await saveDraft(g.organizer, g.round.id, { title: "Bowling night", location: "Alley 9" });
  expect(second.data).toBe(first.data);
  const row = await proposalRow(first.data);
  expect([row.status, row.title, row.location, row.starts_at]).toEqual(["draft", "Bowling night", "Alley 9", null]);
  await expectError(g.organizer.client.rpc("submit_proposal", { p_proposal: first.data }), "invalid_input");
  expect((await roundRow(g.round.id)).status).toBe("awaiting_proposal");
});

test("a start in the past or an end before the start is refused", async () => {
  const past = await saveDraft(g.organizer, g.round.id, await goKarting({ starts_at: "2026-01-01T10:00:00Z", ends_at: null }));
  await expectError(g.organizer.client.rpc("submit_proposal", { p_proposal: past.data }), "invalid_input");
  const fields = await goKarting();
  const backwards = await saveDraft(g.organizer, g.round.id, { ...fields, ends_at: new Date(new Date(fields.starts_at!).getTime() - 60_000).toISOString() });
  await expectError(g.organizer.client.rpc("submit_proposal", { p_proposal: backwards.data }), "invalid_input");
});

test("unsafe links, absurd costs and overlong text are refused", async () => {
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x", event_url: "javascript:alert(1)" }), "invalid_input");
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x", map_url: "ftp://example.com" }), "invalid_input");
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x", cost_per_person: -1 }), "invalid_input");
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x".repeat(81) }), "invalid_input");
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x", currency: "euro" }), "invalid_input");
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x", starts_at: "next tuesday" }), "invalid_input");
});

test("other members cannot read the organizer's draft", async () => {
  await saveDraft(g.organizer, g.round.id, await goKarting());
  expect((await others[0].client.from("activity_proposals").select("id")).data).toEqual([]);
  expect((await g.organizer.client.from("activity_proposals").select("id")).data).toHaveLength(1);
});

test("submitting opens a 48-hour ballot and notifies the group", async () => {
  const { proposal, ballot: ballotId } = await propose(g.organizer, g.round.id);
  const b = await ballot(ballotId);
  expect([b.kind, b.subject_id, b.threshold, b.status]).toEqual(["proposal", proposal, 6, "open"]);
  expect(new Date(b.closes_at).getTime() - new Date(b.opens_at).getTime()).toBe(48 * 3_600_000);
  expect((await roundRow(g.round.id)).status).toBe("voting");
  expect((await proposalRow(proposal)).attempt).toBe(1);
  expect(await notificationsOf(others[0], "proposal_submitted")).toHaveLength(1);
  expect(await notificationsOf(g.organizer, "proposal_submitted")).toHaveLength(0);
  expect((await others[0].client.from("activity_proposals").select("title")).data).toEqual([{ title: "Go-karting" }]);
});

test("six of ten Yes approves: an event exists with all ten members expected", async () => {
  const { proposal, ballot: ballotId } = await propose(g.organizer, g.round.id);
  expect(await voteAll(others.slice(0, 5), ballotId, true)).toBe("open");
  expect(await voteAll([others[5]], ballotId, true)).toBe("passed");

  expect((await proposalRow(proposal)).status).toBe("approved");
  expect((await roundRow(g.round.id)).status).toBe("approved");
  const event = await eventOfRound(g.round.id);
  expect([event.title, Number(event.cost_per_person), event.currency, event.organizer_id, event.status]).toEqual(
    ["Go-karting", 35, "EUR", g.organizer.id, "upcoming"],
  );
  expect(event.event_url).toBe("https://example.com/booking");
  const list = await attendees(event.id);
  expect(Object.keys(list)).toHaveLength(10);
  expect(new Set(Object.values(list))).toEqual(new Set(["expected"]));
  const approved = await notificationsOf(others[9 - 1], "proposal_approved");
  expect(approved).toHaveLength(1);
  expect(approved[0].link).toBe(`/g/${g.group}/events/${event.id}`);
});

test("five of ten Yes is not enough", async () => {
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  expect(await voteAll(others.slice(0, 5), ballotId, true)).toBe("open");
  expect(await eventOfRound(g.round.id)).toBeNull();
});

test("a suspended member is expected at the event but had no vote", async () => {
  await suspend(g.group, others[8]);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  expect((await ballot(ballotId)).threshold).toBe(5); // 9 voters
  await expectError(vote(others[8], ballotId, true), "not_a_voter");
  await voteAll(others.slice(0, 5), ballotId, true);
  const event = await eventOfRound(g.round.id);
  expect((await attendees(event.id))[others[8].id]).toBe("expected");
});

test("too few Yes at the deadline rejects it; the organizer is told to try again and gets 24 hours", async () => {
  const { proposal, ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 4), ballotId, true);
  await advanceClock(48.1);
  await sql`select public.close_due_ballots()`;

  expect((await ballot(ballotId)).status).toBe("failed");
  expect((await proposalRow(proposal)).status).toBe("rejected");
  const round = await roundRow(g.round.id);
  expect(round.status).toBe("awaiting_proposal");
  const left = new Date(round.proposal_deadline).getTime() - (await sql`select public.app_now() as n`)[0].n.getTime();
  expect(Math.round(left / 3_600_000)).toBe(24);
  const told = await notificationsOf(g.organizer, "proposal_rejected");
  expect(told.map((n) => n.title)).toEqual(["Not this one. Time for another idea."]);
  expect(await notificationsOf(others[0], "proposal_rejected")).toHaveLength(1);
});

test("after a rejection the same organizer can submit attempt 2, and it can pass", async () => {
  const first = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 5), first.ballot, false); // 5 No of 10: 6 Yes is out of reach
  expect((await ballot(first.ballot)).status).toBe("failed");
  const second = await propose(g.organizer, g.round.id, { title: "Bowling" });
  expect((await proposalRow(second.proposal)).attempt).toBe(2);
  await voteAll(others.slice(0, 6), second.ballot, true);
  expect((await eventOfRound(g.round.id)).title).toBe("Bowling");
});

test("a second proposal cannot be started while one is in voting", async () => {
  await propose(g.organizer, g.round.id);
  await expectError(saveDraft(g.organizer, g.round.id, { title: "Another" }), "round_not_open");
});

test("only one proposal per round can ever be approved", async () => {
  const { proposal, ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 6), ballotId, true);
  const forced = sql`
    insert into public.activity_proposals (group_id, round_id, author_id, attempt, status, title)
    select group_id, round_id, author_id, 2, 'approved', 'Forced' from public.activity_proposals where id = ${proposal}`;
  await expect(forced).rejects.toThrow(/duplicate key/);
});

test("the event date may lie weeks after the round's week", async () => {
  const far = new Date(new Date(g.round.ends_at).getTime() + 40 * 24 * 3_600_000).toISOString();
  const { ballot: ballotId } = await propose(g.organizer, g.round.id, { starts_at: far, ends_at: null });
  await voteAll(others.slice(0, 6), ballotId, true);
  expect(new Date((await eventOfRound(g.round.id)).starts_at).toISOString()).toBe(far);
});

test("a rejection that lands after the week ended makes the week missed, with no suspension", async () => {
  // Submitted late in the week, so the 48-hour vote runs past Monday.
  await sql`update public.weekly_rounds set proposal_deadline = ends_at where id = ${g.round.id}`;
  await advanceClock(6 * 24);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await advanceClock(48.1);
  await sql`select public.close_due_ballots()`;
  expect((await ballot(ballotId)).status).toBe("failed");
  const round = await roundRow(g.round.id);
  expect([round.status, round.miss_reason]).toEqual(["missed", "all_rejected"]);
  expect((await admin.from("member_suspensions").select("id")).data).toEqual([]);
});

test("rejected proposals stay readable to members, with their votes", async () => {
  const { proposal, ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 5), ballotId, false);
  const seen = await others[7].client.from("activity_proposals").select("status, title").eq("id", proposal);
  expect(seen.data).toEqual([{ status: "rejected", title: "Go-karting" }]);
  const votes = await others[7].client.from("ballot_votes").select("user_id").eq("ballot_id", ballotId);
  expect(votes.data).toHaveLength(5);
});

test("outsiders cannot read proposals, events or attendees, or use the proposal functions", async () => {
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await voteAll(others.slice(0, 6), ballotId, true);
  const outsider = await createUser("outsider@test.dev");
  for (const table of ["activity_proposals", "events", "event_attendees"]) {
    expect((await outsider.client.from(table).select("*")).data, table).toEqual([]);
  }
  await expectError(saveDraft(outsider, g.round.id, { title: "x" }), "forbidden");
  expect((await others[0].client.rpc("close_due_ballots")).error).not.toBeNull();
});

test("running the jobs does not disturb an open vote", async () => {
  const { ballot: ballotId } = await propose(g.organizer, g.round.id);
  await runJobs();
  expect((await ballot(ballotId)).status).toBe("open");
});
