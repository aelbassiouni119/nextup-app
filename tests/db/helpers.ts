import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { expect } from "vitest";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!url || !/127\.0\.0\.1|localhost/.test(url)) {
  throw new Error("Database tests only run against local Supabase. Run `npm run env:local` first.");
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Service-role client: bypasses RLS. Tests use it to build fixtures. */
export const admin: SupabaseClient = createClient(url, serviceKey, noSession);

/** Direct SQL connection, for resets and for fixtures the API cannot express. */
export const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

export function anonClient(): SupabaseClient {
  return createClient(url, anonKey, noSession);
}

export type TestUser = { id: string; email: string; client: SupabaseClient };

/** Creates a confirmed, passwordless user and returns a client signed in as that user. */
export async function createUser(email: string): Promise<TestUser> {
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;

  return { id: data.user.id, email, client: await signInAs(email) };
}

/** Signs an existing user in the way the app does: with a one-time token, never a password. */
export async function signInAs(email: string): Promise<SupabaseClient> {
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw link.error;

  const client = anonClient();
  const verified = await client.auth.verifyOtp({
    type: "email",
    token_hash: link.data.properties.hashed_token,
  });
  if (verified.error) throw verified.error;
  return client;
}

/** Removes every user and every row in the public schema. */
export async function resetDb(): Promise<void> {
  const tables = await sql<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public'`;
  if (tables.length > 0) {
    const names = tables.map((t) => `public."${t.tablename}"`).join(", ");
    await sql.unsafe(`truncate ${names} restart identity cascade`);
  }
  await sql`delete from auth.users`;
}

/** Asserts that a Supabase call failed with exactly this application error code. */
export async function expectError(
  call: PromiseLike<{ error: { message: string } | null }>,
  code: string,
): Promise<void> {
  const { error } = await call;
  expect(error?.message).toBe(code);
}
