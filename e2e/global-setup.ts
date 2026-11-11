import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import postgres from "postgres";
import { clearMail } from "./mailpit";

/** Every end-to-end run starts from an empty local database and an empty inbox. */
export default async function globalSetup() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!/127\.0\.0\.1|localhost/.test(url)) {
    throw new Error("End-to-end tests only run against local Supabase.");
  }
  execSync("supabase db reset --no-seed", { stdio: "pipe" });
  await clearMail();

  // The tests move the database clock and run the scheduled work themselves; the real
  // five-minute job would fire in the middle of them. `npm run db:reset` switches it back on.
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await sql`select cron.alter_job(jobid, active := false) from cron.job where jobname = 'next-up-jobs'`;
  await sql.end();
}
