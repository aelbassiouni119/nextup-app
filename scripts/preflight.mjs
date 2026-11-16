// Checks the configuration of a deployment before it goes live.
// Run with the deployment's environment loaded, e.g.:
//   node --env-file=.env.production scripts/preflight.mjs
// Exits with code 1 if anything required is missing or unsafe.

const env = process.env;
const problems = [];
const warnings = [];

const required = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_APP_URL", "BOOTSTRAP_EMAIL"];
for (const name of required) {
  if (!env[name]?.trim()) problems.push(`${name} is not set.`);
}

const isLocal = (value) => /\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value ?? "");

for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_APP_URL"]) {
  const value = env[name]?.trim();
  if (!value) continue;
  if (!value.startsWith("https://")) problems.push(`${name} must start with https:// (passkeys, push and the camera need it).`);
  if (isLocal(value)) problems.push(`${name} points at this machine or a private network.`);
  if (value.endsWith("/")) problems.push(`${name} must not end with a slash.`);
}

// These two switch on code-free sign-in when they point at a local machine.
if (env.MAILPIT_URL?.trim()) problems.push("MAILPIT_URL is for local development only. Remove it.");
if (env.DATABASE_URL?.trim()) warnings.push("DATABASE_URL is only used by tests. The deployed app does not need it.");

if (env.BOOTSTRAP_EMAIL && !/^\S+@\S+\.\S+$/.test(env.BOOTSTRAP_EMAIL.trim())) {
  problems.push("BOOTSTRAP_EMAIL is not an email address.");
}

const push = ["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "PUSH_WEBHOOK_SECRET"];
const pushSet = push.filter((name) => env[name]?.trim());
if (pushSet.length === 0) {
  warnings.push("Push notifications are not configured. The app works without them; members only see the in-app list.");
} else if (pushSet.length < push.length) {
  problems.push(`Push is half configured. Missing: ${push.filter((name) => !pushSet.includes(name)).join(", ")}.`);
} else {
  if (env.VAPID_SUBJECT.includes("example.com")) problems.push("VAPID_SUBJECT still has the example address.");
  if (env.PUSH_WEBHOOK_SECRET.trim().length < 32) problems.push("PUSH_WEBHOOK_SECRET should be at least 32 random characters.");
}

for (const line of warnings) console.log(`note     ${line}`);
for (const line of problems) console.log(`problem  ${line}`);
if (problems.length > 0) {
  console.log(`\n${problems.length} problem${problems.length === 1 ? "" : "s"} to fix before deploying.`);
  process.exit(1);
}
console.log("\nConfiguration looks ready to deploy.");
