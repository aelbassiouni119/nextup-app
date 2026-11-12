/**
 * Sets up push notifications for LOCAL development:
 *   - generates VAPID keys and a webhook secret into .env.local (existing ones are kept)
 *   - tells the local database where to knock every minute to trigger delivery
 * Run with: npm run push:setup   (then restart `npm run dev`)
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { generateVAPIDKeys } from "web-push";

const ENV = ".env.local";
if (!existsSync(ENV)) throw new Error("Run `npm run env:local` first.");
process.loadEnvFile(ENV);

if (!/127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")) {
  throw new Error("push:setup is for local development only.");
}

let text = readFileSync(ENV, "utf8");
const set = (key: string, value: string) => {
  if (new RegExp(`^${key}=.+$`, "m").test(text)) return process.env[key]!;
  text = text.replace(new RegExp(`^${key}=.*\\n?`, "m"), "") + `${key}=${value}\n`;
  return value;
};

const keys = generateVAPIDKeys();
set("NEXT_PUBLIC_VAPID_PUBLIC_KEY", keys.publicKey);
set("VAPID_PRIVATE_KEY", keys.privateKey);
set("VAPID_SUBJECT", "mailto:dev@nextup.test");
const secret = set("PUSH_WEBHOOK_SECRET", randomBytes(24).toString("base64url"));
writeFileSync(ENV, text);

const port = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3210").port || "3210";
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
await sql`
  insert into public.job_config (key, value) values
    ('push_webhook_url', ${`http://host.docker.internal:${port}/api/v1/jobs/push`}),
    ('push_webhook_secret', ${secret})
  on conflict (key) do update set value = excluded.value`;
await sql.end();

console.log("Push is set up for local development. Restart `npm run dev` to load the new keys.");
console.log("Note: `npm test` and `npm run db:reset` clear the database, including this setting; run push:setup again afterwards.");
