/**
 * Fills the LOCAL database with a fictional friend group for development.
 * Run with: npm run seed:demo
 *
 * Everything created here is demo data: the people and the group are invented.
 * It refuses to run against anything but local Supabase.
 */
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!/127\.0\.0\.1|localhost/.test(url)) {
  throw new Error("seed:demo only runs against local Supabase.");
}

const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const GROUP = "The Thursday Club";
const PEOPLE = [
  { name: "Mara Keller", role: "owner", bio: "Always knows a place." },
  { name: "Jonas Frei", role: "admin", bio: "Will bring snacks." },
  { name: "Lea Baumann", role: "member", bio: "" },
  { name: "Nico Steiner", role: "member", bio: "Competitive about bowling." },
  { name: "Sofia Meier", role: "member", bio: "" },
  { name: "Tim Huber", role: "member", bio: "Late, but worth it." },
] as const;

async function main() {
  const existing = await admin.from("groups").select("id").eq("name", GROUP).maybeSingle();
  if (existing.data) {
    console.log(`"${GROUP}" already exists; nothing to do.`);
    return;
  }

  const ids: string[] = [];
  for (const person of PEOPLE) {
    const email = `${person.name.split(" ")[0].toLowerCase()}@demo.nextup.test`;
    const created = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) throw created.error;
    ids.push(created.data.user.id);
    await admin
      .from("profiles")
      .update({ display_name: person.name, bio: person.bio || null })
      .eq("id", created.data.user.id);
  }

  const group = await admin
    .from("groups")
    .insert({ name: GROUP, description: "Demo data. Six invented friends who meet every week.", created_by: ids[0] })
    .select("id")
    .single();
  if (group.error) throw group.error;

  const members = PEOPLE.map((person, i) => ({ group_id: group.data.id, user_id: ids[i], role: person.role }));
  const inserted = await admin.from("group_members").insert(members);
  if (inserted.error) throw inserted.error;

  console.log(`Created "${GROUP}" with ${PEOPLE.length} demo members.`);
  console.log("Sign in as mara@demo.nextup.test (owner); the code arrives in the local inbox.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
