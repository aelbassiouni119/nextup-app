import { insertGroup, insertMember } from "./fixtures";
import { admin, createUser, resetDb, sql, type TestUser } from "./helpers";

/** Moves the database clock (`app_now()`) to the given instant. */
export async function setClock(iso: string | Date): Promise<void> {
  const target = new Date(iso).toISOString();
  await sql`
    insert into public.app_clock (id, offset_seconds)
    values (true, extract(epoch from (${target}::timestamptz - now())))
    on conflict (id) do update set offset_seconds = excluded.offset_seconds`;
}

/** Moves the database clock forward by a number of hours from where it is now. */
export async function advanceClock(hours: number): Promise<void> {
  const [{ now }] = await sql<{ now: Date }[]>`select public.app_now() as now`;
  await setClock(new Date(now.getTime() + hours * 3_600_000));
}

export async function dbNow(): Promise<Date> {
  const [{ now }] = await sql<{ now: Date }[]>`select public.app_now() as now`;
  return now;
}

export type Loop = { group: string; users: TestUser[] };

/** A fresh group of `n` members. users[0] is the owner. The clock is reset to real time. */
export async function groupOf(n: number, timezone = "Europe/Zurich"): Promise<Loop> {
  await resetDb();
  const users = await Promise.all(
    Array.from({ length: n }, (_, i) => createUser(`m${String(i).padStart(2, "0")}@test.dev`)),
  );
  const group = await insertGroup("Loop Group", users[0]);
  if (timezone !== "Europe/Zurich") {
    await admin.from("groups").update({ timezone }).eq("id", group);
  }
  for (const user of users.slice(1)) await insertMember(group, user, "member");
  return { group, users };
}

/** Opens a ballot directly through the internal function, with a subject that points nowhere. */
export async function openTestBallot(
  group: string,
  options: { kind?: string; exclude?: string | null; hours?: number } = {},
): Promise<string> {
  const { kind = "proposal", exclude = null, hours = 48 } = options;
  const [row] = await sql<{ id: string }[]>`
    select public.open_ballot(
      ${group}::uuid, ${kind}, gen_random_uuid(),
      public.app_now() + make_interval(hours => ${hours}), ${exclude}::uuid
    ) as id`;
  return row.id;
}

export async function ballot(id: string) {
  const { data, error } = await admin.from("ballots").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

export async function suspend(group: string, user: TestUser, days = 7): Promise<void> {
  await sql`
    insert into public.member_suspensions (group_id, user_id, reason, starts_at, ends_at)
    values (${group}, ${user.id}, 'test', public.app_now(), public.app_now() + make_interval(days => ${days}))`;
}

export const vote = (user: TestUser, ballotId: string, choice: boolean) =>
  user.client.rpc("cast_vote", { p_ballot: ballotId, p_choice: choice });

/** Casts the same vote for several members, one after another; returns the last status. */
export async function voteAll(users: TestUser[], ballotId: string, choice: boolean): Promise<string> {
  let status = "open";
  for (const user of users) {
    const { data, error } = await vote(user, ballotId, choice);
    if (error) throw new Error(error.message);
    status = data;
  }
  return status;
}

// --- Rotation helpers ------------------------------------------------------------------------

/** Monday 08:00 Europe/Zurich (winter time) of week `n`, counting from Monday 4 January 2027. */
export function monday(n: number, hour = 8, minute = 0): Date {
  return new Date(Date.UTC(2027, 0, 4 + 7 * n, hour - 1, minute));
}

export async function startLoop(g: Loop): Promise<void> {
  const { error } = await g.users[0].client.rpc("start_loop", { p_group: g.group });
  if (error) throw new Error(error.message);
}

/** Which job function `runJobsAt` calls. Task 8 switches this to the full runner. */
const JOB = "run_due_jobs";

/** Moves the clock to `at` and runs the scheduled work once. */
export async function runJobsAt(at: string | Date): Promise<void> {
  await setClock(at);
  await runJobs();
}

export async function runJobs(): Promise<void> {
  await sql.unsafe(`select public.${JOB}()`);
}

export type Round = {
  id: string;
  week_start: string;
  starts_at: string;
  ends_at: string;
  organizer_id: string | null;
  original_organizer_id: string;
  status: string;
  proposal_deadline: string;
  claimed: boolean;
  attempts: number;
  miss_reason: string | null;
};

export async function rounds(group: string): Promise<Round[]> {
  const { data, error } = await admin.from("weekly_rounds").select("*").eq("group_id", group).order("week_start");
  if (error) throw error;
  return data as Round[];
}

export async function currentRound(group: string): Promise<Round> {
  const all = await rounds(group);
  if (all.length === 0) throw new Error("no round yet");
  return all[all.length - 1];
}

export function userById(g: Loop, id: string | null): TestUser {
  const user = g.users.find((u) => u.id === id);
  if (!user) throw new Error(`no test user ${id}`);
  return user;
}

/** A group of `n` with the loop started; the first round (week 0) already exists. */
export async function loopAtWeekZero(n: number): Promise<Loop & { round: Round; organizer: TestUser }> {
  const g = await groupOf(n);
  await startLoop(g);
  await runJobsAt(monday(0, 8, 5));
  const round = await currentRound(g.group);
  return { ...g, round, organizer: userById(g, round.organizer_id) };
}

// --- Proposal helpers ------------------------------------------------------------------------

export type ProposalFields = Partial<{
  title: string;
  description: string;
  starts_at: string | null;
  ends_at: string | null;
  location: string;
  map_url: string;
  event_url: string;
  cost_per_person: number;
  currency: string;
  notes: string;
}>;

/** A complete, valid proposal: go-karting ten days from the database's current time. */
export async function goKarting(overrides: ProposalFields = {}): Promise<ProposalFields> {
  const start = new Date((await dbNow()).getTime() + 10 * 24 * 3_600_000);
  return {
    title: "Go-karting",
    description: "Indoor track, two heats and a final.",
    starts_at: start.toISOString(),
    ends_at: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
    location: "Kartbahn Zürich, Hardstrasse 1",
    event_url: "https://example.com/booking",
    cost_per_person: 35,
    currency: "EUR",
    ...overrides,
  };
}

export const saveDraft = (user: TestUser, roundId: string, fields: ProposalFields) =>
  user.client.rpc("save_proposal_draft", { p_round: roundId, p_fields: fields });

/** Saves a draft and submits it for voting. Returns the proposal and its ballot. */
export async function propose(
  user: TestUser,
  roundId: string,
  overrides: ProposalFields = {},
): Promise<{ proposal: string; ballot: string }> {
  const draft = await saveDraft(user, roundId, await goKarting(overrides));
  if (draft.error) throw new Error(draft.error.message);
  const submitted = await user.client.rpc("submit_proposal", { p_proposal: draft.data });
  if (submitted.error) throw new Error(submitted.error.message);
  return { proposal: draft.data, ballot: submitted.data };
}

export async function proposalRow(id: string) {
  const { data, error } = await admin.from("activity_proposals").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

export async function eventOfRound(roundId: string) {
  const { data } = await admin.from("events").select("*").eq("round_id", roundId).maybeSingle();
  return data;
}

export async function attendees(eventId: string): Promise<Record<string, string>> {
  const { data } = await admin.from("event_attendees").select("user_id, status").eq("event_id", eventId);
  return Object.fromEntries(data!.map((a) => [a.user_id, a.status]));
}

export async function notificationsOf(user: TestUser, kind?: string) {
  let query = admin.from("notifications").select("kind, title, body, link").eq("user_id", user.id);
  if (kind) query = query.eq("kind", kind);
  const { data } = await query.order("created_at");
  return data!;
}

export async function roundRow(id: string): Promise<Round> {
  const { data, error } = await admin.from("weekly_rounds").select("*").eq("id", id).single();
  if (error) throw error;
  return data as Round;
}

// --- Accountability helpers ------------------------------------------------------------------

export const enforceDeadlines = () => sql`select public.enforce_proposal_deadlines()`;
export const closeWeeks = () => sql`select public.close_ended_weeks()`;

export async function suspensions(group: string) {
  const { data } = await admin.from("member_suspensions").select("user_id, reason, starts_at, ends_at").eq("group_id", group);
  return data!;
}

export type MemberStats = {
  user_id: string;
  organized: number;
  attended: number;
  excused: number;
  missed: number;
  not_verified: number;
  proposals_missed: number;
  suspended_until: string | null;
};

export async function statsFor(viewer: TestUser, group: string): Promise<Record<string, MemberStats>> {
  const { data, error } = await viewer.client.rpc("group_member_stats", { p_group: group });
  if (error) throw new Error(error.message);
  return Object.fromEntries((data as MemberStats[]).map((row) => [row.user_id, row]));
}

/** Tuesday 20:05 of week `n`: five minutes after the default proposal deadline. */
export const afterDeadline = (n: number) => monday(n, 44, 5);

// --- Event helpers ---------------------------------------------------------------------------

export type EventRow = {
  id: string;
  group_id: string;
  organizer_id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  status: string;
};

/** Week zero with an approved activity: the organizer proposed and six others voted Yes. */
export async function loopWithEvent(n = 10, overrides: ProposalFields = {}) {
  const g = await loopAtWeekZero(n);
  const others = g.users.filter((u) => u.id !== g.organizer.id);
  const { ballot: ballotId } = await propose(g.organizer, g.round.id, overrides);
  await voteAll(others.slice(0, Math.floor(n / 2) + 1), ballotId, true);
  const event = (await eventOfRound(g.round.id)) as EventRow;
  if (!event) throw new Error("proposal was not approved");
  return { ...g, others, event };
}

export async function eventRow(id: string): Promise<EventRow> {
  const { data, error } = await admin.from("events").select("*").eq("id", id).single();
  if (error) throw error;
  return data as EventRow;
}

export async function requestAbsence(user: TestUser, eventId: string, reason = "Family dinner") {
  const { data, error } = await user.client.rpc("request_absence", { p_event: eventId, p_reason: reason });
  if (error) throw new Error(error.message);
  const { data: row } = await admin.from("absence_requests").select("ballot_id").eq("id", data).single();
  return { request: data as string, ballot: row!.ballot_id as string };
}

export async function absenceStatus(id: string): Promise<string> {
  const { data } = await admin.from("absence_requests").select("status").eq("id", id).single();
  return data!.status;
}

export const finalizeDue = () => sql`select public.finalize_due_events()`;
