import { existsSync } from "node:fs";
import postgres from "postgres";

/**
 * The scheduled job runs every five minutes in the local database. While tests move the
 * clock around it would fire in the middle of them, so it is paused for the run and
 * switched back on (with the clock reset to real time) afterwards.
 */
async function setJobActive(active: boolean): Promise<void> {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const cron = await sql`select to_regclass('cron.job') as present`;
    if (cron[0].present) {
      await sql`select cron.alter_job(jobid, active := ${active}) from cron.job where jobname = 'next-up-jobs'`;
    }
    if (active) await sql`delete from public.app_clock`.catch(() => {});
  } finally {
    await sql.end();
  }
}

export async function setup() {
  await setJobActive(false);
}

export async function teardown() {
  await setJobActive(true);
}
