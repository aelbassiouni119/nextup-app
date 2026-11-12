import { beforeEach, expect, test } from "vitest";
import { insertGroup } from "./fixtures";
import { admin, createUser, expectError, sql, type TestUser } from "./helpers";
import { eventOfRound, goKarting, loopAtWeekZero, proposalRow, saveDraft, voteAll, type Loop, type Round } from "./loop";

let g: Loop & { round: Round; organizer: TestUser };
let member: TestUser;
let other: TestUser;

beforeEach(async () => {
  g = await loopAtWeekZero(4);
  [member, other] = g.users.filter((u) => u.id !== g.organizer.id && u.id !== g.users[0].id);
});

const idea = { title: "Escape room", description: "The pirate one", link: "https://example.com/escape", location: "Old Town", cost_per_person: 28, currency: "CHF", category: "games" };

async function save(who: TestUser, fields: Record<string, unknown> = idea, id: string | null = null): Promise<string> {
  const { data, error } = await who.client.rpc("save_idea", { p_group: g.group, p_idea: id, p_fields: fields });
  if (error) throw new Error(error.message);
  return data;
}

test("any member saves an idea; others in the group see it; outsiders do not", async () => {
  const id = await save(member);
  const seen = await other.client.from("activity_ideas").select("title, location, category, author_id").eq("id", id);
  expect(seen.data).toEqual([{ title: "Escape room", location: "Old Town", category: "games", author_id: member.id }]);
  const outsider = await createUser("outsider@test.dev");
  expect((await outsider.client.from("activity_ideas").select("id")).data).toEqual([]);
  await expectError(outsider.client.rpc("save_idea", { p_group: g.group, p_idea: null, p_fields: idea }), "forbidden");
});

test("only the author or an admin edits or deletes it", async () => {
  const id = await save(member);
  await expectError(other.client.rpc("save_idea", { p_group: g.group, p_idea: id, p_fields: { ...idea, title: "Hijacked" } }), "forbidden");
  await expectError(other.client.rpc("delete_idea", { p_idea: id }), "forbidden");
  await save(member, { ...idea, title: "Escape room 2" }, id);
  await save(g.users[0], { ...idea, title: "Owner edit" }, id);
  expect((await admin.from("activity_ideas").select("title").eq("id", id).single()).data!.title).toBe("Owner edit");
  expect((await member.client.rpc("delete_idea", { p_idea: id })).error).toBeNull();
  expect((await admin.from("activity_ideas").select("id")).data).toEqual([]);
});

test("bad links, overlong text, negative costs and unknown categories are refused", async () => {
  const bad = (fields: Record<string, unknown>) => member.client.rpc("save_idea", { p_group: g.group, p_idea: null, p_fields: { ...idea, ...fields } });
  await expectError(bad({ link: "javascript:alert(1)" }), "invalid_input");
  await expectError(bad({ title: "" }), "invalid_input");
  await expectError(bad({ title: "x".repeat(81) }), "invalid_input");
  await expectError(bad({ description: "x".repeat(1001) }), "invalid_input");
  await expectError(bad({ cost_per_person: -5 }), "invalid_input");
  await expectError(bad({ category: "nonsense" }), "invalid_input");
  expect((await admin.from("activity_ideas").select("id")).data).toEqual([]);
});

test("favoriting toggles, is per person, and is refused for another group's idea", async () => {
  const id = await save(member);
  expect((await other.client.rpc("toggle_idea_favorite", { p_idea: id })).data).toBe(true);
  expect((await member.client.rpc("toggle_idea_favorite", { p_idea: id })).data).toBe(true);
  expect((await other.client.rpc("toggle_idea_favorite", { p_idea: id })).data).toBe(false);
  const { data } = await member.client.from("idea_favorites").select("user_id").eq("idea_id", id);
  expect(data).toEqual([{ user_id: member.id }]);
  const outsider = await createUser("outsider@test.dev");
  await expectError(outsider.client.rpc("toggle_idea_favorite", { p_idea: id }), "forbidden");
});

test("saving an idea creates no notification and no vote", async () => {
  await save(member);
  expect(await sql`select 1 from public.notifications where kind not in ('organizer_selected')`).toHaveLength(0);
  expect(await sql`select 1 from public.ballots`).toHaveLength(0);
});

test("the organizer turns an idea into this week's draft; the idea stays; a chosen date is kept", async () => {
  const id = await save(member);
  const fields = await goKarting();
  await saveDraft(g.organizer, g.round.id, { title: "Something else", starts_at: fields.starts_at });
  const { data: draft, error } = await g.organizer.client.rpc("use_idea", { p_idea: id, p_round: g.round.id });
  expect(error).toBeNull();
  const row = await proposalRow(draft);
  expect(row).toMatchObject({ status: "draft", title: "Escape room", description: "The pirate one", location: "Old Town", event_url: "https://example.com/escape", currency: "CHF", category: "games" });
  expect(Number(row.cost_per_person)).toBe(28);
  expect(new Date(row.starts_at).toISOString()).toBe(new Date(fields.starts_at!).toISOString());
  expect((await admin.from("activity_ideas").select("id")).data).toHaveLength(1);
});

test("use_idea is only for this week's organizer, while the week awaits a proposal", async () => {
  const id = await save(member);
  await expectError(member.client.rpc("use_idea", { p_idea: id, p_round: g.round.id }), "forbidden");
  const { data: draft } = await g.organizer.client.rpc("use_idea", { p_idea: id, p_round: g.round.id });
  await sql`update public.activity_proposals set starts_at = public.app_now() + interval '5 days' where id = ${draft}`;
  await g.organizer.client.rpc("submit_proposal", { p_proposal: draft });
  await expectError(g.organizer.client.rpc("use_idea", { p_idea: id, p_round: g.round.id }), "round_not_open");
});

test("an idea from another group cannot be used, and a deleted one fails cleanly", async () => {
  const stranger = await createUser("stranger@test.dev");
  const elsewhere = await insertGroup("Elsewhere", stranger);
  const { data: foreign } = await stranger.client.rpc("save_idea", { p_group: elsewhere, p_idea: null, p_fields: idea });
  await saveDraft(g.organizer, g.round.id, { title: "My own plan" });
  await expectError(g.organizer.client.rpc("use_idea", { p_idea: foreign, p_round: g.round.id }), "not_found");

  const id = await save(member);
  await member.client.rpc("delete_idea", { p_idea: id });
  await expectError(g.organizer.client.rpc("use_idea", { p_idea: id, p_round: g.round.id }), "not_found");
  const { data } = await admin.from("activity_proposals").select("title").eq("round_id", g.round.id);
  expect(data).toEqual([{ title: "My own plan" }]); // the draft is as it was
});

test("an approved proposal passes its category on to the event; an unknown category is refused", async () => {
  await expectError(saveDraft(g.organizer, g.round.id, { title: "x", category: "nonsense" } as never), "invalid_input");
  const draft = await saveDraft(g.organizer, g.round.id, { ...(await goKarting()), category: "sports" } as never);
  const { data: ballot } = await g.organizer.client.rpc("submit_proposal", { p_proposal: draft.data });
  await voteAll(g.users.filter((u) => u.id !== g.organizer.id), ballot, true);
  expect((await eventOfRound(g.round.id)).category).toBe("sports");
});

test("a person can save at most 30 ideas a day", async () => {
  for (let i = 0; i < 30; i++) await save(member, { title: `Idea ${i}` });
  await expectError(member.client.rpc("save_idea", { p_group: g.group, p_idea: null, p_fields: { title: "One more" } }), "rate_limited");
});
