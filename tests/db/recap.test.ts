import { beforeEach, expect, test } from "vitest";
import { createUser, expectError, sql, type TestUser } from "./helpers";
import { groupOf, notificationsOf, runJobsAt, type Loop } from "./loop";
import { clearBuckets, insertAsset, unlock } from "./media-helpers";

let g: Loop;
let [a, b, c, d]: TestUser[] = [];
let week = 0;

type Seed = { title: string; at: string; organizer: TestUser; category?: string; attended?: TestUser[]; missed?: TestUser[]; excused?: TestUser[]; status?: string };

/** Writes a finished activity straight into the database, with its attendance. */
async function seedEvent(seed: Seed): Promise<string> {
  week += 1;
  const [{ id: round }] = await sql`
    insert into public.weekly_rounds (group_id, week_start, starts_at, ends_at, organizer_id, original_organizer_id, status, proposal_deadline)
    values (${g.group}, '2020-01-01'::date + ${week * 7}::int, ${seed.at}, ${seed.at}, ${seed.organizer.id}, ${seed.organizer.id}, 'approved', ${seed.at})
    returning id`;
  const [{ id: proposal }] = await sql`
    insert into public.activity_proposals (group_id, round_id, author_id, status, title, category)
    values (${g.group}, ${round}, ${seed.organizer.id}, 'approved', ${seed.title}, ${seed.category ?? null}) returning id`;
  const [{ id: event }] = await sql`
    insert into public.events (group_id, round_id, proposal_id, organizer_id, title, starts_at, status)
    values (${g.group}, ${round}, ${proposal}, ${seed.organizer.id}, ${seed.title}, ${seed.at}, ${seed.status ?? "completed"}) returning id`;
  const rows = [
    ...(seed.attended ?? []).map((u) => [u.id, "attended"]),
    ...(seed.missed ?? []).map((u) => [u.id, "missed"]),
    ...(seed.excused ?? []).map((u) => [u.id, "excused"]),
  ];
  for (const [user, status] of rows) {
    await sql`insert into public.event_attendees (event_id, user_id, status) values (${event}, ${user}, ${status})`;
  }
  return event;
}

const recap = async (who: TestUser, year: number) => {
  const { data, error } = await who.client.rpc("group_recap", { p_group: g.group, p_year: year });
  if (error) throw new Error(error.message);
  return data;
};

beforeEach(async () => {
  await clearBuckets();
  g = await groupOf(4);
  [a, b, c, d] = g.users;
  week = 0;
});

test("a year with no finished activity has no recap", async () => {
  await seedEvent({ title: "Planned only", at: "2026-05-01T18:00:00Z", organizer: a, status: "upcoming" });
  await seedEvent({ title: "Cancelled", at: "2026-06-01T18:00:00Z", organizer: a, status: "cancelled" });
  expect(await recap(a, 2026)).toBeNull();
});

test("the headline numbers match the stored rows", async () => {
  await seedEvent({ title: "Bowling", at: "2026-03-07T18:00:00Z", organizer: a, category: "games", attended: [a, b, c], missed: [d] });
  await seedEvent({ title: "Hike", at: "2026-03-21T08:00:00Z", organizer: b, category: "outdoors", attended: [a, b], excused: [c], missed: [d] });
  await seedEvent({ title: "Dinner", at: "2026-09-12T18:00:00Z", organizer: a, category: "games", attended: [a, b, c, d] });
  await seedEvent({ title: "Last year", at: "2025-09-12T18:00:00Z", organizer: c, attended: [a] });

  const data = await recap(d, 2026);
  expect(data).toMatchObject({
    year: 2026,
    activities: 3,
    organizers: 2,
    busiest_month: { month: 3, count: 2 },
    attendance: { attended: 9, excused: 1, missed: 2 },
    categories: [{ category: "games", count: 2 }, { category: "outdoors", count: 1 }],
  });
  expect(data.attendance.rate).toBeCloseTo(9 / 11, 3);
  expect(data.memorable.map((m: { title: string }) => m.title)).toContain("Dinner");
  expect((await recap(d, 2025)).activities).toBe(1);
});

test("photos and highlights never include hidden photos, unlocked or not", async () => {
  const event = await seedEvent({ title: "Bowling", at: "2026-03-07T18:00:00Z", organizer: a, attended: [a, b] });
  const shown = await insertAsset(g.group, b, { event });
  const hidden = await insertAsset(g.group, b, { event, hidden: true });
  await sql`update public.media_assets set created_at = '2026-03-08T10:00:00Z'`;

  for (const unlockFirst of [false, true]) {
    if (unlockFirst) await unlock(a, g.group);
    const data = await recap(a, 2026);
    expect(data.photos).toBe(1);
    expect(data.highlights.map((h: { asset_id: string }) => h.asset_id)).toEqual([shown.id]);
    expect(JSON.stringify(data)).not.toContain(hidden.id);
  }
});

test("a year whose photos are all hidden counts none and has no highlights", async () => {
  const event = await seedEvent({ title: "Bowling", at: "2026-03-07T18:00:00Z", organizer: a, attended: [a] });
  await insertAsset(g.group, b, { event, hidden: true });
  await sql`update public.media_assets set created_at = '2026-03-08T10:00:00Z'`;
  const data = await recap(a, 2026);
  expect(data.photos).toBe(0);
  expect(data.highlights).toEqual([]);
  expect(data.awards.find((w: { key: string }) => w.key === "photographer")).toBeUndefined();
});

test("the year follows the group's timezone", async () => {
  // 31 December 2026, 23:30 in Zurich is already 22:30 UTC on the same day; 00:30 on 1 January is 23:30 UTC on 31 December.
  await seedEvent({ title: "New Year's Eve", at: "2026-12-31T22:30:00Z", organizer: a, attended: [a] });
  await seedEvent({ title: "After midnight", at: "2026-12-31T23:30:00Z", organizer: a, attended: [a] });
  expect((await recap(a, 2026)).activities).toBe(1);
  expect((await recap(a, 2027)).activities).toBe(1);
});

test("awards are shared on a tie, need real numbers, and are never negative", async () => {
  await seedEvent({ title: "One", at: "2026-02-07T18:00:00Z", organizer: a, attended: [a, b, c], missed: [d] });
  await seedEvent({ title: "Two", at: "2026-04-07T18:00:00Z", organizer: b, attended: [a, b], missed: [c, d] });
  const data = await recap(a, 2026);
  const award = (key: string) => data.awards.find((w: { key: string }) => w.key === key);

  expect([...award("planner").user_ids].sort()).toEqual([a.id, b.id].sort()); // one each: shared
  expect([...award("always_there").user_ids].sort()).toEqual([a.id, b.id].sort()); // c missed one
  expect(award("photographer")).toBeUndefined(); // nobody uploaded
  expect(award("idea_machine")).toBeUndefined();
  expect(data.awards.map((w: { key: string }) => w.key).every((k: string) => ["planner", "always_there", "photographer", "idea_machine"].includes(k))).toBe(true);
  expect(JSON.stringify(data)).not.toContain(d.id); // the person who missed most is named nowhere
});

test("showing up once is not enough for the attendance award", async () => {
  await seedEvent({ title: "Only one", at: "2026-02-07T18:00:00Z", organizer: a, attended: [a, b] });
  const data = await recap(a, 2026);
  expect(data.awards.find((w: { key: string }) => w.key === "always_there")).toBeUndefined();
});

test("categories count only activities that have one", async () => {
  await seedEvent({ title: "No kind", at: "2026-02-07T18:00:00Z", organizer: a, attended: [a] });
  expect((await recap(a, 2026)).categories).toEqual([]);
});

test("outsiders get nothing", async () => {
  await seedEvent({ title: "One", at: "2026-02-07T18:00:00Z", organizer: a, attended: [a] });
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("group_recap", { p_group: g.group, p_year: 2026 }), "forbidden");
  expect((await a.client.rpc("recap_data", { p_group: g.group, p_year: 2026 })).error).not.toBeNull();
});

test("the recap is announced once, in January, only to groups that have one", async () => {
  await seedEvent({ title: "One", at: "2026-02-07T18:00:00Z", organizer: a, attended: [a] });
  await runJobsAt("2026-12-31T20:00:00Z");
  expect(await notificationsOf(b, "recap_available")).toEqual([]);
  await runJobsAt("2027-01-01T07:30:00Z"); // 08:30 in Zurich: too early
  expect(await notificationsOf(b, "recap_available")).toEqual([]);
  await runJobsAt("2027-01-01T08:05:00Z"); // 09:05
  await runJobsAt("2027-01-02T08:05:00Z");
  const told = await notificationsOf(b, "recap_available");
  expect(told).toHaveLength(1);
  expect(told[0].link).toBe(`/g/${g.group}/recap/2026`);

  // A group with nothing finished last year hears nothing.
  const empty = await groupOf(3);
  await runJobsAt("2027-01-03T08:05:00Z");
  expect(await notificationsOf(empty.users[1], "recap_available")).toEqual([]);
});

// --- Review hardening ----------------------------------------------------------------------

test("photographer and idea machine go to whoever did most, shared on a tie", async () => {
  const event = await seedEvent({ title: "One", at: "2026-02-07T18:00:00Z", organizer: a, attended: [a, b] });
  for (const who of [b, b, c, c, d]) await insertAsset(g.group, who, { event });
  await sql`update public.media_assets set created_at = '2026-02-08T10:00:00Z'`;
  for (const [who, title] of [[a, "Idea 1"], [a, "Idea 2"], [b, "Idea 3"]] as const) {
    await who.client.rpc("save_idea", { p_group: g.group, p_idea: null, p_fields: { title } });
  }
  await sql`update public.activity_ideas set created_at = '2026-05-01T10:00:00Z'`;

  const data = await recap(a, 2026);
  const award = (key: string) => data.awards.find((w: { key: string }) => w.key === key);
  expect([...award("photographer").user_ids].sort()).toEqual([b.id, c.id].sort());
  expect(award("photographer").value).toBe(2);
  expect(award("idea_machine")).toMatchObject({ user_ids: [a.id], value: 2 });
});

test("highlights are at most six photos spread over the year; the most photographed activities come first", async () => {
  const early = await seedEvent({ title: "Early", at: "2026-01-10T18:00:00Z", organizer: a, attended: [a, b] });
  const mid = await seedEvent({ title: "Mid", at: "2026-06-10T18:00:00Z", organizer: a, attended: [a, b, c] });
  const late = await seedEvent({ title: "Late", at: "2026-11-10T18:00:00Z", organizer: a, attended: [a] });
  await seedEvent({ title: "Bare", at: "2026-12-01T18:00:00Z", organizer: a, attended: [a, b, c, d] });
  const dates: Record<string, string> = {};
  for (let i = 0; i < 8; i++) dates[(await insertAsset(g.group, b, { event: early })).id] = `2026-01-${11 + i}T10:00:00Z`;
  for (let i = 0; i < 3; i++) dates[(await insertAsset(g.group, b, { event: mid })).id] = `2026-06-${11 + i}T10:00:00Z`;
  dates[(await insertAsset(g.group, b, { event: late })).id] = "2026-11-11T10:00:00Z";
  for (const [id, at] of Object.entries(dates)) await sql`update public.media_assets set created_at = ${at} where id = ${id}`;

  const data = await recap(a, 2026);
  expect(data.highlights).toHaveLength(6);
  const months = new Set(data.highlights.map((h: { asset_id: string }) => dates[h.asset_id].slice(5, 7)));
  expect(months.size).toBeGreaterThan(1); // not all from the first evening
  expect(data.memorable.map((m: { title: string }) => m.title)).toEqual(["Early", "Mid", "Late"]);
});

test("recap years lists every year with a finished activity, newest first, to members only", async () => {
  await seedEvent({ title: "Old", at: "2024-03-01T18:00:00Z", organizer: a, attended: [a] });
  await seedEvent({ title: "New", at: "2026-03-01T18:00:00Z", organizer: a, attended: [a] });
  await seedEvent({ title: "Cancelled", at: "2025-03-01T18:00:00Z", organizer: a, status: "cancelled" });
  expect((await a.client.rpc("recap_years", { p_group: g.group })).data).toEqual([2026, 2024]);
  const outsider = await createUser("outsider-years@test.dev");
  await expectError(outsider.client.rpc("recap_years", { p_group: g.group }), "forbidden");
});
