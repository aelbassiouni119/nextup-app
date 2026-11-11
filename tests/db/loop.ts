import { insertGroup, insertMember } from "./fixtures";
import { admin, createUser, resetDb, sql, type TestUser } from "./helpers";

/** Moves the database clock (`app_now()`) to the given instant. */
export async function setClock(iso: string | Date): Promise<void> {
  const target = new Date(iso).toISOString();
  await sql`
    insert into public.app_clock (id, offset_seconds)
    values (true, extract(epoch from (${target}::timestamptz - now()))::bigint)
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
