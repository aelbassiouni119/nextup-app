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
