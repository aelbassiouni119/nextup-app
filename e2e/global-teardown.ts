import { existsSync } from "node:fs";
import postgres from "postgres";

/** Puts the local database back the way a developer expects it: real time, job running. */
export default async function globalTeardown() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    await sql`delete from public.app_clock`;
    await sql`select cron.alter_job(jobid, active := true) from cron.job where jobname = 'next-up-jobs'`;
  } finally {
    await sql.end();
  }
}
