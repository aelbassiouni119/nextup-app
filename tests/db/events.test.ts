import { beforeEach, expect, test } from "vitest";
import { admin, createUser, expectError, type TestUser } from "./helpers";
import {
  absenceStatus, advanceClock, attendees, ballot, eventRow, finalizeDue, loopWithEvent, notificationsOf,
  requestAbsence, setClock, statsFor, vote, voteAll, type EventRow, type Loop,
} from "./loop";

let g: Loop & { organizer: TestUser; others: TestUser[]; event: EventRow };
let absentee: TestUser;
let voters: TestUser[];

beforeEach(async () => {
  g = await loopWithEvent(10);
  // A plain member: not the organizer and not the group owner (users[0]), who may manage events.
  absentee = g.others.find((u) => u.id !== g.users[0].id)!;
  g.others = [absentee, ...g.others.filter((u) => u.id !== absentee.id)];
  voters = g.users.filter((u) => u.id !== absentee.id);
});

const startOf = () => new Date(g.event.starts_at).getTime();
const mark = (by: TestUser, user: TestUser, status: string) =>
  by.client.rpc("mark_attendance", { p_event: g.event.id, p_user: user.id, p_status: status });

test("an absence approved by a majority of the others excuses the member", async () => {
  const a = await requestAbsence(absentee, g.event.id);
  expect((await ballot(a.ballot)).threshold).toBe(5); // 9 voters
  await voteAll(voters.slice(0, 5), a.ballot, true);
  expect(await absenceStatus(a.request)).toBe("approved");
  expect((await attendees(g.event.id))[absentee.id]).toBe("excused");
  expect(await notificationsOf(absentee, "absence_result")).toHaveLength(1);
  expect(await notificationsOf(voters[8], "absence_requested")).toHaveLength(1);
});

test("the requester does not vote on their own absence", async () => {
  const a = await requestAbsence(absentee, g.event.id);
  await expectError(vote(absentee, a.ballot, true), "not_a_voter");
});

test("a rejected absence leaves the member expected", async () => {
  const a = await requestAbsence(absentee, g.event.id);
  await voteAll(voters.slice(0, 5), a.ballot, false);
  expect(await absenceStatus(a.request)).toBe("rejected");
  expect((await attendees(g.event.id))[absentee.id]).toBe("expected");
});

test("an absence still undecided when the event starts counts as rejected", async () => {
  const a = await requestAbsence(absentee, g.event.id);
  await voteAll(voters.slice(0, 4), a.ballot, true);
  expect(new Date((await ballot(a.ballot)).closes_at).getTime()).toBeLessThanOrEqual(startOf());
  await setClock(new Date(startOf() + 60_000));
  await finalizeDue();
  expect(await absenceStatus(a.request)).toBe("rejected");
  expect((await attendees(g.event.id))[absentee.id]).toBe("expected");
});

test("absence request rules: a reason, before the start, one at a time, expected members only", async () => {
  await expectError(absentee.client.rpc("request_absence", { p_event: g.event.id, p_reason: "  " }), "invalid_input");
  await expectError(absentee.client.rpc("request_absence", { p_event: g.event.id, p_reason: "x".repeat(281) }), "invalid_input");
  await requestAbsence(absentee, g.event.id);
  await expectError(absentee.client.rpc("request_absence", { p_event: g.event.id, p_reason: "again" }), "already_requested");
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("request_absence", { p_event: g.event.id, p_reason: "hi" }), "forbidden");
  await setClock(new Date(startOf() + 60_000));
  await expectError(g.others[1].client.rpc("request_absence", { p_event: g.event.id, p_reason: "late" }), "event_started");
});

test("the reason is readable by group members and not by outsiders", async () => {
  await requestAbsence(absentee, g.event.id, "Sister's wedding");
  const seen = await voters[3].client.from("absence_requests").select("reason");
  expect(seen.data).toEqual([{ reason: "Sister's wedding" }]);
  const outsider = await createUser("outsider@test.dev");
  expect((await outsider.client.from("absence_requests").select("reason")).data).toEqual([]);
});

test("the organizer edits the address freely; a member cannot", async () => {
  const edit = (user: TestUser) =>
    user.client.rpc("update_event_details", { p_event: g.event.id, p_fields: { location: "New track, Gate B", notes: "Bring ID" } });
  await expectError(edit(absentee), "forbidden");
  expect((await edit(g.organizer)).error).toBeNull();
  const row = await eventRow(g.event.id);
  expect(row.location).toBe("New track, Gate B");
  expect(row.title).toBe("Go-karting");
  expect(new Date(row.starts_at).getTime()).toBe(startOf());
  await expectError(
    g.organizer.client.rpc("update_event_details", { p_event: g.event.id, p_fields: { event_url: "javascript:x" } }),
    "invalid_input",
  );
});

const changeDate = (user: TestUser, startsAt: string) =>
  user.client.rpc("request_event_change", { p_event: g.event.id, p_starts_at: startsAt, p_ends_at: null });

test("changing the date needs a majority; until then the date is unchanged", async () => {
  const later = new Date(startOf() + 3 * 86_400_000).toISOString();
  await expectError(changeDate(absentee, later), "forbidden");
  const { data: ballotId, error } = await changeDate(g.organizer, later);
  expect(error).toBeNull();
  expect((await ballot(ballotId)).kind).toBe("event_change");
  await voteAll(g.others.slice(0, 5), ballotId, true);
  expect(new Date((await eventRow(g.event.id)).starts_at).getTime()).toBe(startOf());
  await voteAll([g.others[5]], ballotId, true);
  expect(new Date((await eventRow(g.event.id)).starts_at).toISOString()).toBe(later);
  expect(await notificationsOf(absentee, "event_change_result")).toHaveLength(1);
});

test("a rejected date change leaves everything as it was, and only one change vote runs at a time", async () => {
  const later = new Date(startOf() + 3 * 86_400_000).toISOString();
  const { data: ballotId } = await changeDate(g.organizer, later);
  await expectError(changeDate(g.organizer, later), "ballot_open");
  await expectError(g.organizer.client.rpc("request_event_cancel", { p_event: g.event.id }), "ballot_open");
  await voteAll(g.others.slice(0, 5), ballotId, false);
  expect(new Date((await eventRow(g.event.id)).starts_at).getTime()).toBe(startOf());
  await expectError(changeDate(g.organizer, "2020-01-01T10:00:00Z"), "invalid_input");
});

test("after an approved date change, approved absences stay and a rejected member can ask again", async () => {
  const excused = await requestAbsence(absentee, g.event.id);
  await voteAll(voters.slice(0, 5), excused.ballot, true);
  const refused = await requestAbsence(g.others[1], g.event.id);
  await voteAll(g.users.filter((u) => u.id !== g.others[1].id).slice(0, 5), refused.ballot, false);

  const { data: ballotId } = await changeDate(g.organizer, new Date(startOf() + 86_400_000).toISOString());
  await voteAll(g.others.slice(2, 8), ballotId, true);

  expect((await attendees(g.event.id))[absentee.id]).toBe("excused");
  const again = await requestAbsence(g.others[1], g.event.id, "Can't do the new date");
  expect(await absenceStatus(again.request)).toBe("pending");
});

test("a cancelled event leaves no attendance records and counts in nobody's stats", async () => {
  const pending = await requestAbsence(absentee, g.event.id);
  const { data: ballotId, error } = await g.organizer.client.rpc("request_event_cancel", { p_event: g.event.id });
  expect(error).toBeNull();
  await voteAll(g.others.slice(1, 7), ballotId, true);
  expect((await eventRow(g.event.id)).status).toBe("cancelled");
  expect(await attendees(g.event.id)).toEqual({});
  expect(await absenceStatus(pending.request)).toBe("void");
  expect((await ballot(pending.ballot)).status).toBe("cancelled");
  const stats = await statsFor(absentee, g.group);
  expect(Object.values(stats).every((s) => s.attended + s.missed + s.excused + s.not_verified + s.organized === 0)).toBe(true);
  await setClock(new Date(startOf() + 40 * 3_600_000));
  await finalizeDue();
  expect((await eventRow(g.event.id)).status).toBe("cancelled");
});

test("attendance cannot be marked before the event starts", async () => {
  await expectError(mark(g.organizer, absentee, "attended"), "event_not_started");
});

test("only the organizer or an admin marks attendance, and only valid statuses", async () => {
  await setClock(new Date(startOf() + 60_000));
  await expectError(mark(absentee, absentee, "attended"), "forbidden");
  await expectError(mark(g.organizer, absentee, "expected"), "invalid_input");
  expect((await mark(g.organizer, absentee, "attended")).error).toBeNull();
  const owner = g.users[0];
  expect((await mark(owner, g.others[1], "attended")).error).toBeNull();
  const { data } = await admin.from("event_attendees").select("status, method, updated_by").eq("event_id", g.event.id).eq("user_id", absentee.id).single();
  expect(data).toEqual({ status: "attended", method: "manual", updated_by: g.organizer.id });
});

test("closing an event where some were marked attended turns the rest into missed", async () => {
  await setClock(new Date(startOf() + 60_000));
  for (const user of g.others.slice(0, 6)) await mark(g.organizer, user, "attended");
  expect((await g.organizer.client.rpc("complete_event", { p_event: g.event.id })).error).toBeNull();
  const list = await attendees(g.event.id);
  expect(Object.values(list).filter((s) => s === "attended")).toHaveLength(6);
  expect(Object.values(list).filter((s) => s === "missed")).toHaveLength(4);
  expect((await eventRow(g.event.id)).status).toBe("completed");
});

test("closing an event where nobody was marked turns everyone into not_verified, never missed", async () => {
  await setClock(new Date(startOf() + 60_000));
  await expectError(absentee.client.rpc("complete_event", { p_event: g.event.id }), "forbidden");
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  expect(new Set(Object.values(await attendees(g.event.id)))).toEqual(new Set(["not_verified"]));
});

test("excused members stay excused when the event closes", async () => {
  const a = await requestAbsence(absentee, g.event.id);
  await voteAll(voters.slice(0, 5), a.ballot, true);
  await setClock(new Date(startOf() + 60_000));
  await mark(g.organizer, g.others[1], "attended");
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  expect((await attendees(g.event.id))[absentee.id]).toBe("excused");
});

test("an event closes by itself 24 hours after it ends", async () => {
  const end = new Date(g.event.ends_at!).getTime();
  await setClock(new Date(end + 23 * 3_600_000));
  await finalizeDue();
  expect((await eventRow(g.event.id)).status).toBe("upcoming");
  await setClock(new Date(end + 24 * 3_600_000 + 60_000));
  await finalizeDue();
  await finalizeDue();
  expect((await eventRow(g.event.id)).status).toBe("completed");
});

test("without an end time it closes 28 hours after it starts", async () => {
  g = await loopWithEvent(4, { ends_at: null });
  await setClock(new Date(startOf() + 27.5 * 3_600_000));
  await finalizeDue();
  expect((await eventRow(g.event.id)).status).toBe("upcoming");
  await setClock(new Date(startOf() + 28.1 * 3_600_000));
  await finalizeDue();
  expect((await eventRow(g.event.id)).status).toBe("completed");
});

test("a correction after closing is saved and written to the audit log with old and new value", async () => {
  await setClock(new Date(startOf() + 60_000));
  await mark(g.organizer, g.others[1], "attended");
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  expect((await attendees(g.event.id))[absentee.id]).toBe("missed");
  expect((await mark(g.organizer, absentee, "attended")).error).toBeNull();
  expect((await attendees(g.event.id))[absentee.id]).toBe("attended");
  const { data } = await admin.from("audit_log").select("target").eq("action", "attendance.marked").order("id", { ascending: false }).limit(1);
  expect(data![0].target).toMatchObject({ user_id: absentee.id, from: "missed", to: "attended" });
});

test("stats count organized, attended, excused and missed per member across completed events", async () => {
  const a = await requestAbsence(absentee, g.event.id);
  await voteAll(voters.slice(0, 5), a.ballot, true);
  await setClock(new Date(startOf() + 60_000));
  await mark(g.organizer, g.organizer, "attended");
  await mark(g.organizer, g.others[1], "attended");
  await g.organizer.client.rpc("complete_event", { p_event: g.event.id });
  const stats = await statsFor(g.others[5], g.group);
  expect(stats[g.organizer.id]).toMatchObject({ organized: 1, attended: 1, missed: 0 });
  expect(stats[absentee.id]).toMatchObject({ excused: 1, attended: 0, missed: 0 });
  expect(stats[g.others[2].id]).toMatchObject({ missed: 1, attended: 0 });
});

test("internal event functions are closed to clients", async () => {
  for (const [name, args] of [["finalize_due_events", {}], ["finalize_event", { p_event: g.event.id }]] as const) {
    expect((await g.organizer.client.rpc(name, args)).error, name).not.toBeNull();
  }
  await advanceClock(1);
});
