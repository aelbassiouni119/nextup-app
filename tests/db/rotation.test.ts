import postgres from "postgres";
import { expect, test } from "vitest";
import { insertMember } from "./fixtures";
import { admin, createUser, expectError, sql } from "./helpers";
import { currentRound, groupOf, monday, rounds, runJobs, runJobsAt, setClock, startLoop } from "./loop";

test("start_loop needs three members", async () => {
  const g = await groupOf(2);
  await expectError(g.users[0].client.rpc("start_loop", { p_group: g.group }), "too_few_members");
});

test("only an owner or admin can start the loop, and only once", async () => {
  const g = await groupOf(3);
  await expectError(g.users[1].client.rpc("start_loop", { p_group: g.group }), "forbidden");
  await startLoop(g);
  await expectError(g.users[0].client.rpc("start_loop", { p_group: g.group }), "already_started");
});

test("a group that has not started gets no rounds", async () => {
  const g = await groupOf(4);
  await runJobsAt(monday(0, 9));
  expect(await rounds(g.group)).toEqual([]);
});

test("no round is created for the week in which the loop was started", async () => {
  const g = await groupOf(4);
  await setClock(monday(0, 12)); // Monday noon, after that week's 08:00 start
  await startLoop(g);
  await runJobsAt(monday(0, 13));
  await runJobsAt(new Date(monday(1).getTime() - 60_000));
  expect(await rounds(g.group)).toEqual([]);
  await runJobsAt(monday(1));
  expect(await rounds(g.group)).toHaveLength(1);
});

test("the first round appears at Monday 08:00 group time and not a minute earlier", async () => {
  const g = await groupOf(4);
  await setClock(monday(-1, 12)); // started during the week before
  await startLoop(g);
  await runJobsAt(monday(0, 7, 59));
  expect(await rounds(g.group)).toEqual([]);
  await runJobsAt(monday(0, 8, 0));
  const round = await currentRound(g.group);
  expect(round.week_start).toBe("2027-01-04");
  expect(round.status).toBe("awaiting_proposal");
  expect(new Date(round.starts_at).toISOString()).toBe("2027-01-04T07:00:00.000Z");
  // Tuesday 20:00 Zurich = 36 hours after the week starts.
  expect(new Date(round.proposal_deadline).toISOString()).toBe("2027-01-05T19:00:00.000Z");
  expect(g.users.map((u) => u.id)).toContain(round.organizer_id);
  expect(round.original_organizer_id).toBe(round.organizer_id);
});

test("every member organizes once before anyone repeats", async () => {
  const g = await groupOf(5);
  await startLoop(g);
  for (let week = 0; week < 6; week++) await runJobsAt(monday(week, 8, 5));
  const organizers = (await rounds(g.group)).map((r) => r.original_organizer_id);
  expect(new Set(organizers.slice(0, 5)).size).toBe(5);
  const { data: cycles } = await admin.from("rotation_cycles").select("number, completed_at").eq("group_id", g.group).order("number");
  expect(cycles!.map((c) => [c.number, c.completed_at !== null])).toEqual([[1, true], [2, false]]);
});

test("cycles are shuffled: three cycles of six do not all come out in the same order", async () => {
  const g = await groupOf(6);
  await startLoop(g);
  for (let week = 0; week < 18; week++) await runJobsAt(monday(week, 9, 5));
  const organizers = (await rounds(g.group)).map((r) => r.original_organizer_id);
  const cycles = [0, 6, 12].map((start) => organizers.slice(start, start + 6));
  for (const cycle of cycles) expect(new Set(cycle).size).toBe(6);
  const same = cycles.every((cycle) => cycle.join() === cycles[0].join());
  expect(same).toBe(false);
});

test("running the job twice in the same week creates one round", async () => {
  const g = await groupOf(4);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  await runJobs();
  await runJobsAt(monday(0, 20));
  expect(await rounds(g.group)).toHaveLength(1);
});

test("two jobs racing create one round", async () => {
  const g = await groupOf(4);
  await startLoop(g);
  await setClock(monday(0, 8, 5));
  const second = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    await Promise.all([sql`select public.start_due_rounds()`, second`select public.start_due_rounds()`]);
  } finally {
    await second.end();
  }
  expect(await rounds(g.group)).toHaveLength(1);
  const { data } = await admin.from("rotation_entries").select("status");
  expect(data!.filter((e) => e.status === "done")).toHaveLength(1);
});

test("a skipped week gets no round and the rotation does not advance", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  const skip = await g.users[0].client.rpc("skip_week", { p_group: g.group, p_week_start: "2027-01-11" });
  expect(skip.error).toBeNull();
  for (let week = 0; week < 4; week++) await runJobsAt(monday(week, 8, 5));
  const all = await rounds(g.group);
  expect(all.map((r) => r.week_start)).toEqual(["2027-01-04", "2027-01-18", "2027-01-25"]);
  expect(new Set(all.map((r) => r.original_organizer_id)).size).toBe(3);
});

test("skipping is for admins, for real week starts, and only before the week begins", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  await setClock(monday(0, 8, 5));
  const skip = (user: number, date: string) =>
    g.users[user].client.rpc("skip_week", { p_group: g.group, p_week_start: date });
  await expectError(skip(1, "2027-01-11"), "forbidden");
  await expectError(skip(0, "2027-01-12"), "invalid_input"); // a Tuesday
  await expectError(skip(0, "2027-01-04"), "week_already_started");
  expect((await skip(0, "2027-01-11")).error).toBeNull();
  const undo = await g.users[0].client.rpc("unskip_week", { p_group: g.group, p_week_start: "2027-01-11" });
  expect(undo.error).toBeNull();
  await runJobsAt(monday(1, 8, 5));
  expect(await rounds(g.group)).toHaveLength(1);
});

test("a member who joins mid-cycle gets a turn in the current cycle", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  const late = await createUser("late@test.dev");
  await insertMember(g.group, late, "member");
  for (let week = 1; week < 4; week++) await runJobsAt(monday(week, 8, 5));
  const organizers = (await rounds(g.group)).map((r) => r.original_organizer_id);
  expect(new Set(organizers).size).toBe(4);
  expect(organizers).toContain(late.id);
});

test("a member who left is never picked", async () => {
  const g = await groupOf(4);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  const first = (await currentRound(g.group)).organizer_id;
  const leaver = g.users.find((u) => u.id !== first && u.id !== g.users[0].id)!;
  await leaver.client.rpc("leave_group", { p_group: g.group });
  for (let week = 1; week < 6; week++) await runJobsAt(monday(week, 8, 5));
  expect((await rounds(g.group)).map((r) => r.original_organizer_id)).not.toContain(leaver.id);
});

test("the daylight-saving week starts at 08:00 local time, once", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  await runJobsAt("2027-03-22T07:05:00Z"); // Monday 08:05 CET
  const before = await currentRound(g.group);
  expect(new Date(before.ends_at).toISOString()).toBe("2027-03-29T06:00:00.000Z");
  await runJobsAt("2027-03-29T05:59:00Z"); // 07:59 CEST: not yet
  expect(await rounds(g.group)).toHaveLength(1);
  await runJobsAt("2027-03-29T06:00:00Z"); // 08:00 CEST
  await runJobsAt("2027-03-29T07:00:00Z");
  const all = await rounds(g.group);
  expect(all).toHaveLength(2);
  expect(new Date(all[1].starts_at).toISOString()).toBe("2027-03-29T06:00:00.000Z");
});

test("a group in another timezone starts at its own 08:00", async () => {
  const g = await groupOf(3, "America/New_York");
  await setClock("2027-01-01T12:00:00Z"); // the Friday before
  await startLoop(g);
  await runJobsAt("2027-01-04T12:59:00Z");
  expect(await rounds(g.group)).toEqual([]);
  await runJobsAt("2027-01-04T13:00:00Z"); // 08:00 EST
  expect(await rounds(g.group)).toHaveLength(1);
});

test("rotation_overview shows who has had a turn but hides the upcoming order", async () => {
  const g = await groupOf(5);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  await runJobsAt(monday(1, 8, 5));
  const { data, error } = await g.users[3].client.rpc("rotation_overview", { p_group: g.group });
  expect(error).toBeNull();
  const all = await rounds(g.group);
  expect(data.current.organizer_id).toBe(all[1].organizer_id);
  expect([...data.done].sort()).toEqual(all.map((r) => r.original_organizer_id).sort());
  expect(data.remaining).toEqual([...data.remaining].sort());
  expect(data.remaining).toHaveLength(3);
  expect(data.history.map((h: { week_start: string }) => h.week_start)).toEqual(["2027-01-11", "2027-01-04"]);
  expect(JSON.stringify(data)).not.toContain("position");
});

test("clients cannot read the rotation order, and outsiders get no overview", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  expect((await g.users[1].client.from("rotation_entries").select("*")).data ?? []).toEqual([]);
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("rotation_overview", { p_group: g.group }), "forbidden");
  expect((await outsider.client.from("weekly_rounds").select("id")).data).toEqual([]);
  expect((await g.users[1].client.rpc("start_due_rounds")).error).not.toBeNull();
  expect((await g.users[1].client.rpc("pick_organizer", { p_group: g.group })).error).not.toBeNull();
});

test("the organizer and the group are notified once", async () => {
  const g = await groupOf(3);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  await runJobs();
  const round = await currentRound(g.group);
  const { data } = await admin.from("notifications").select("user_id, kind, link");
  expect(data).toHaveLength(3);
  expect(data!.every((n) => n.kind === "organizer_selected" && n.link === `/g/${g.group}/week`)).toBe(true);
  const { data: mine } = await admin.from("notifications").select("title").eq("user_id", round.organizer_id!);
  expect(mine![0].title).toBe("You're organizing this week");
});
