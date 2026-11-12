/**
 * Helpers for end-to-end tests: acting as members who are not in a browser, and moving
 * the database clock. Everything here talks to the LOCAL Supabase stack only.
 */
import { existsSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";
import postgres from "postgres";
import { latestCode } from "./mailpit";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (!/127\.0\.0\.1|localhost/.test(url ?? "")) {
  throw new Error("End-to-end tests only run against local Supabase.");
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, noSession);
export const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

/**
 * Empties the local database: every user and every row. Each test file starts with this, so
 * the files do not depend on the order they run in.
 */
export async function resetData(): Promise<void> {
  const tables = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`;
  await sql.unsafe(`truncate ${tables.map((t) => `public."${t.tablename}"`).join(", ")} restart identity cascade`);
  await sql`delete from auth.users`;
}

export type Actor = { id: string; email: string; name: string; client: SupabaseClient };

/** Creates a member with a name and signs them in once, so they count as a real account. */
export async function createActor(email: string, name: string): Promise<Actor> {
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error) throw created.error;
  await admin.from("profiles").update({ display_name: name }).eq("id", created.data.user.id);

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw link.error;
  const client = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, noSession);
  const verified = await client.auth.verifyOtp({ type: "email", token_hash: link.data.properties.hashed_token });
  if (verified.error) throw verified.error;

  // The sign-in above counts as "a code was just sent", and the auth server allows one per
  // minute. Forget it, so this person can also sign in through the real screen right away.
  await sql`update auth.users set recovery_sent_at = null, confirmation_sent_at = null where id = ${created.data.user.id}`;

  return { id: created.data.user.id, email, name, client };
}

export async function addMember(groupId: string, actor: Actor): Promise<void> {
  const { error } = await admin.from("group_members").insert({ group_id: groupId, user_id: actor.id, role: "member" });
  if (error) throw error;
}

/** Calls a database function as this member and fails loudly if it is refused. */
export async function act<T = unknown>(actor: Actor, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await actor.client.rpc(fn, args);
  if (error) throw new Error(`${actor.name} → ${fn}: ${error.message}`);
  return data as T;
}

export async function setClock(iso: string): Promise<void> {
  await sql`
    insert into public.app_clock (id, offset_seconds)
    values (true, extract(epoch from (${iso}::timestamptz - now())))
    on conflict (id) do update set offset_seconds = excluded.offset_seconds`;
}

/** Moves the clock and runs the scheduled work once, as the 5-minute job would. */
export async function runJobsAt(iso: string): Promise<void> {
  await setClock(iso);
  await sql`select public.run_due_jobs()`;
}

/** Signs in through the real screen with the emailed code. */
export async function signInWithCode(page: Page, email: string): Promise<void> {
  const since = new Date(Date.now() - 1000);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  await page.getByLabel("Code").fill(await latestCode(email, since));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Wait until the app has finished sending the person to their group (or to "create a group").
  await page.waitForURL(/\/(g\/[0-9a-f-]{36}|groups\/new)$/);
  await page.waitForLoadState("networkidle");
}

/**
 * Takes a group behind the scenes to an approved activity on Saturday 9 January 2027, 19:00
 * Zurich time: rotation started, organizer picked, go-karting proposed and voted through.
 * `everyone[0]` must be the group's owner.
 */
export async function approvedActivity(groupId: string, everyone: Actor[]): Promise<{ eventId: string; organizer: Actor }> {
  await setClock("2026-12-31T12:00:00Z");
  await act(everyone[0], "start_loop", { p_group: groupId });
  await runJobsAt("2027-01-04T07:05:00Z");

  const { data: round } = await admin.from("weekly_rounds").select("id, organizer_id").eq("group_id", groupId).single();
  const organizer = everyone.find((a) => a.id === round!.organizer_id)!;
  const draft = await act<string>(organizer, "save_proposal_draft", {
    p_round: round!.id,
    p_fields: { title: "Go-karting", starts_at: "2027-01-09T18:00:00Z", location: "Kartbahn Zürich", cost_per_person: 35, currency: "EUR" },
  });
  const ballot = await act<string>(organizer, "submit_proposal", { p_proposal: draft });
  for (const voter of everyone) {
    const { data: status } = await admin.from("ballots").select("status").eq("id", ballot).single();
    if (status!.status !== "open") break;
    await act(voter, "cast_vote", { p_ballot: ballot, p_choice: true });
  }

  const { data: event } = await admin.from("events").select("id").eq("round_id", round!.id).single();
  return { eventId: event!.id, organizer };
}

/** As `approvedActivity`, then everyone is marked present and the event is closed. */
export async function finishedActivity(groupId: string, everyone: Actor[]): Promise<{ eventId: string; organizer: Actor }> {
  const { eventId, organizer } = await approvedActivity(groupId, everyone);
  await setClock("2027-01-09T18:05:00Z");
  for (const person of everyone) {
    await act(organizer, "mark_attendance", { p_event: eventId, p_user: person.id, p_status: "attended" });
  }
  await act(organizer, "complete_event", { p_event: eventId });
  return { eventId, organizer };
}

/** A real JPEG of the given colour, for upload tests. */
export async function jpeg(colour: string): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp({ create: { width: 1200, height: 900, channels: 3, background: colour } }).jpeg().toBuffer();
}
