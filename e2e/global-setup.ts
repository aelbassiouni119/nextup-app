import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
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
}
