/**
 * Fills the LOCAL database with fictional friend groups for development.
 *
 *   npm run seed:demo             creates the demo data if it is not there
 *   npm run seed:demo -- --fresh  removes the demo data first, then creates it again
 *
 * Everything created here is demo data: the people, groups, activities and "photos"
 * (generated colour pictures) are invented. It refuses to run against anything but
 * local Supabase.
 *
 * Past activities are written straight into the tables. The current week is produced by
 * the app's own functions (job runner, proposal, votes, absence request), so the live
 * screens show exactly what real use would produce.
 */
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import sharp from "sharp";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!/127\.0\.0\.1|localhost/.test(url)) {
  throw new Error("seed:demo only runs against local Supabase.");
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, noSession);
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

const DOMAIN = "demo.nextup.test";
const ZONE = "Europe/Zurich";

type Person = { key: string; name: string; bio: string; id: string; client: SupabaseClient };

const PEOPLE = [
  { key: "mara", name: "Mara Keller", bio: "Always knows a place." },
  { key: "jonas", name: "Jonas Frei", bio: "Will bring snacks." },
  { key: "lea", name: "Lea Baumann", bio: "" },
  { key: "nico", name: "Nico Steiner", bio: "Competitive about bowling." },
  { key: "sofia", name: "Sofia Meier", bio: "" },
  { key: "tim", name: "Tim Huber", bio: "Late, but worth it." },
] as const;

type Key = (typeof PEOPLE)[number]["key"];

type Past = {
  title: string;
  /** Local date and time in the group's timezone, e.g. "2026-03-12 19:00". */
  at: string;
  by: Key;
  category: string;
  location: string;
  description: string;
  cost?: number;
  missed?: Key[];
  excused?: Key[];
  photos?: string[];
  hiddenPhotos?: number;
};

type Idea = { by: Key; title: string; description: string; category: string; location?: string; cost?: number; link?: string; fans: Key[] };

type GroupSpec = {
  name: string;
  description: string;
  roles: Partial<Record<Key, "owner" | "admin" | "member">>;
  album?: string;
  past: Past[];
  /** A week nobody organized: Monday of that week and who should have. */
  missedWeek?: { monday: string; by: Key };
  ideas: Idea[];
};

const THURSDAY_CLUB: GroupSpec = {
  name: "The Thursday Club",
  description: "Demo data. Six invented friends who meet every week.",
  roles: { mara: "owner", jonas: "admin", lea: "member", nico: "member", sofia: "member", tim: "member" },
  album: "https://www.icloud.com/sharedalbum/#B0demoThursdayClub",
  missedWeek: { monday: "2026-10-19", by: "tim" },
  past: [
    { title: "Fondue night", at: "2025-09-18 19:00", by: "mara", category: "food", location: "Chäsalp, Zürich", description: "Half-half, lots of bread, no phones in the pot.", cost: 38, photos: ["The pot", "Before it got messy"] },
    { title: "Bowling", at: "2025-10-16 19:30", by: "nico", category: "games", location: "Bowling West, Zürich", description: "Two rounds. Loser buys the first drinks.", cost: 22, missed: ["tim"], photos: ["Nico's strike face"] },
    { title: "Escape room", at: "2025-11-13 18:30", by: "lea", category: "games", location: "The Escape, Langstrasse", description: "The submarine room. 60 minutes.", cost: 35, excused: ["sofia"], photos: ["Out with 2 minutes left", "The clue wall"] },
    { title: "Christmas market", at: "2025-12-11 18:00", by: "sofia", category: "culture", location: "Sechseläutenplatz", description: "Glühwein, raclette and one lap around the stalls.", cost: 20, photos: ["Lights", "Glühwein round two", "Everyone, finally"] },
    { title: "Sledding on the Rigi", at: "2026-01-15 10:00", by: "jonas", category: "outdoors", location: "Rigi Kulm", description: "Train up, sled down, repeat. Bring gloves.", cost: 45, missed: ["nico"], photos: ["Top of the run", "Jonas, mid-crash", "Hot chocolate stop"] },
    { title: "Ramen crawl", at: "2026-02-12 19:00", by: "tim", category: "food", location: "Kreis 4, Zürich", description: "Three shops, half portions, one winner.", cost: 40, photos: ["Bowl one", "Bowl three, regrets"] },
    { title: "Indoor climbing", at: "2026-03-12 18:30", by: "mara", category: "sports", location: "Minimum Bouldering, Zürich", description: "Bouldering, shoes can be rented. No experience needed.", cost: 28, excused: ["lea"], photos: ["Sofia tops the blue one", "Chalk everywhere"] },
    { title: "Board game café", at: "2026-04-16 19:00", by: "nico", category: "games", location: "Spielbar, Zürich", description: "We finally finish that Catan game.", cost: 12, photos: ["Longest road", "Tim arrives (late)"] },
    { title: "Lake BBQ", at: "2026-05-21 18:00", by: "lea", category: "food", location: "Wollishofen, by the lake", description: "Everyone brings one thing for the grill.", cost: 15, photos: ["Grill master", "Sunset", "Swim after", "The spread"] },
    { title: "Uetliberg sunset hike", at: "2026-06-18 18:30", by: "sofia", category: "outdoors", location: "Uetliberg", description: "Up from Triemli, down by train.", cost: 9, missed: ["tim"], photos: ["Halfway", "The view", "Golden hour"] },
    { title: "Open-air cinema", at: "2026-07-16 20:30", by: "jonas", category: "culture", location: "Kino am See", description: "Bring a blanket. Film starts at dusk.", cost: 24, excused: ["mara"], photos: ["Front row blankets", "Screen at dusk"] },
    { title: "Paddleboarding", at: "2026-08-20 17:30", by: "tim", category: "sports", location: "Strandbad Mythenquai", description: "One hour rental, then a swim.", cost: 25, photos: ["All six upright", "Lea falls in", "After"] },
    { title: "Pub quiz", at: "2026-09-17 19:30", by: "mara", category: "games", location: "Paddy Reilly's", description: "Team name: The Thursday Club. Obviously.", cost: 10, missed: ["nico"], photos: ["Third place!", "Answer sheet"] },
    { title: "Karaoke", at: "2026-10-15 20:00", by: "nico", category: "party", location: "Kanzlei Club", description: "Everyone sings at least once. No exceptions.", cost: 18, photos: ["Duet", "The crowd"], hiddenPhotos: 3 },
    { title: "Pumpkin carving", at: "2026-10-29 18:30", by: "lea", category: "other", location: "Lea's place", description: "Pumpkins provided. Bring a knife you trust.", cost: 8, excused: ["jonas"], photos: ["Line-up", "Sofia's masterpiece"] },
    { title: "Go-karting", at: "2026-11-05 19:00", by: "sofia", category: "sports", location: "Kartbahn Zürich, Hardstrasse 1", description: "Two heats and a final.", cost: 35, photos: ["Podium", "Pit lane", "Helmet hair"] },
    { title: "Thai cooking class", at: "2026-11-12 18:30", by: "jonas", category: "food", location: "Cookuk, Zürich", description: "Green curry and mango sticky rice from scratch.", cost: 65, missed: ["tim"], photos: ["Curry paste by hand", "Plating", "We ate all of it"] },
  ],
  ideas: [
    { by: "nico", title: "Mini golf under blacklight", description: "Indoor, 18 holes, glows in the dark.", category: "games", location: "Schwarzlicht Minigolf", cost: 16, link: "https://example.com/minigolf", fans: ["mara", "lea", "sofia", "tim"] },
    { by: "sofia", title: "Thermal baths evening", description: "Rooftop pool with a view over the city.", category: "other", location: "Hürlimannbad", cost: 42, fans: ["mara", "lea", "jonas"] },
    { by: "tim", title: "Day trip to Lucerne", description: "Train at 9, lake boat, back for dinner.", category: "trip", cost: 60, fans: ["jonas", "nico"] },
    { by: "lea", title: "Pottery workshop", description: "Two hours, everyone takes a mug home.", category: "culture", cost: 55, link: "https://example.com/pottery", fans: ["sofia", "mara"] },
    { by: "mara", title: "Dumpling night at mine", description: "We fold, we steam, we eat about 200.", category: "food", cost: 10, fans: ["tim"] },
    { by: "jonas", title: "Ice skating", description: "Open from late November.", category: "sports", location: "Dolder Kunsteisbahn", cost: 14, fans: [] },
  ],
};

const SUNDAY_HIKERS: GroupSpec = {
  name: "Sunday Hikers",
  description: "Demo data. A second group, to show switching between groups.",
  roles: { jonas: "owner", mara: "admin", lea: "member", nico: "member" },
  past: [
    { title: "Felsenegg ridge", at: "2026-09-06 10:00", by: "jonas", category: "outdoors", location: "Adliswil", description: "Cable car up, ridge walk to Uetliberg.", cost: 12, photos: ["Ridge", "Lunch spot"] },
    { title: "Greifensee loop", at: "2026-10-04 09:30", by: "lea", category: "outdoors", location: "Greifensee", description: "19 km, flat. Coffee in Maur.", missed: ["nico"], photos: ["Morning fog"] },
    { title: "Pfannenstiel", at: "2026-11-08 10:00", by: "mara", category: "outdoors", location: "Meilen", description: "Short one, ends at the tower.", cost: 6, photos: ["The tower", "Three of four"] },
  ],
  ideas: [
    { by: "lea", title: "Sunrise on the Grosser Mythen", description: "Start at 4:30. Worth it once a year.", category: "outdoors", fans: ["jonas", "mara"] },
    { by: "nico", title: "Fondue hut walk", description: "Easy snow walk that ends at a hut.", category: "food", cost: 35, fans: ["mara"] },
  ],
};

// --- Small helpers -----------------------------------------------------------------------------

/** A local date and time in the groups' timezone, as an instant. */
async function instant(local: string): Promise<Date> {
  const [{ at }] = await sql<{ at: Date }[]>`select (${local}::timestamp at time zone ${ZONE}) as at`;
  return at;
}

function mondayOf(localDate: string): string {
  const day = new Date(`${localDate.slice(0, 10)}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

async function call<T = unknown>(who: Person, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await who.client.rpc(fn, args);
  if (error) throw new Error(`${fn} as ${who.key}: ${error.message}`);
  return data as T;
}

/** Signs a demo person in the way the app does: a one-time token, never a password. */
async function signIn(email: string): Promise<SupabaseClient> {
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw link.error;
  const client = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, noSession);
  const verified = await client.auth.verifyOtp({ type: "email", token_hash: link.data.properties.hashed_token });
  if (verified.error) throw verified.error;
  return client;
}

// --- Generated pictures ------------------------------------------------------------------------

const PALETTES: Record<string, [string, string, string]> = {
  food: ["#f59e0b", "#b45309", "#fde68a"],
  games: ["#8b5cf6", "#4c1d95", "#ddd6fe"],
  culture: ["#ec4899", "#831843", "#fbcfe8"],
  outdoors: ["#22c55e", "#14532d", "#bbf7d0"],
  sports: ["#0ea5e9", "#0c4a6e", "#bae6fd"],
  party: ["#f43f5e", "#4c0519", "#fecdd3"],
  trip: ["#14b8a6", "#134e4a", "#99f6e4"],
  other: ["#f97316", "#7c2d12", "#fed7aa"],
};

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A colourful stand-in for a photo: a gradient with soft lights and the caption on it. */
async function picture(category: string, caption: string, n: number) {
  const [a, b, c] = PALETTES[category] ?? PALETTES.other;
  const portrait = n % 3 === 1;
  const [w, h] = portrait ? [1200, 1600] : [1600, 1200];
  // Deterministic "random" positions, so a re-seed produces the same pictures.
  const spot = (i: number, max: number) => Math.round((((n + 1) * (i + 3) * 7919) % 1000) / 1000 * max);
  const lights = Array.from({ length: 7 }, (_, i) =>
    `<circle cx="${spot(i, w)}" cy="${spot(i + 11, h)}" r="${90 + spot(i + 5, 220)}" fill="${c}" opacity="${0.1 + (i % 3) * 0.07}"/>`,
  ).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1" gradientTransform="rotate(${(n * 37) % 90})">
      <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>${lights}
    <text x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="middle" fill="#ffffff" opacity="0.92"
          font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="${portrait ? 84 : 96}">${escapeXml(caption)}</text>
    <text x="${w / 2}" y="${h - 70}" text-anchor="middle" fill="#ffffff" opacity="0.55"
          font-family="Helvetica, Arial, sans-serif" font-size="34">demo picture</text>
  </svg>`;
  const original = await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer();
  const display = await sharp(original).webp({ quality: 82 }).toBuffer();
  const thumb = await sharp(original).resize(400, 400, { fit: "cover" }).webp({ quality: 78 }).toBuffer();
  return { original, display, thumb, width: w, height: h };
}

let pictureCount = 0;

async function addPhoto(input: { group: string; event: string; uploader: string; category: string; caption: string; hidden: boolean; at: Date }) {
  const id = randomUUID();
  const bucket = input.hidden ? "vault" : "media";
  const image = await picture(input.category, input.caption, pictureCount++);
  const files = [
    ["original.jpg", image.original, "image/jpeg"],
    ["display.webp", image.display, "image/webp"],
    ["thumb.webp", image.thumb, "image/webp"],
  ] as const;
  for (const [name, bytes, contentType] of files) {
    const { error } = await admin.storage.from(bucket).upload(`${input.group}/${id}/${name}`, bytes, { contentType, upsert: true });
    if (error) throw error;
  }
  const { error } = await admin.from("media_assets").insert({
    id,
    group_id: input.group,
    event_id: input.event,
    uploader_id: input.uploader,
    hidden: input.hidden,
    bucket,
    path_original: `${input.group}/${id}/original.jpg`,
    path_display: `${input.group}/${id}/display.webp`,
    path_thumb: `${input.group}/${id}/thumb.webp`,
    width: image.width,
    height: image.height,
    size_bytes: image.original.length,
    caption: input.caption,
    created_at: input.at.toISOString(),
  });
  if (error) throw error;
}

// --- Removing earlier demo data ----------------------------------------------------------------

async function removeFiles(group: string) {
  for (const bucket of ["media", "vault"]) {
    const { data: assets } = await admin.storage.from(bucket).list(group, { limit: 1000 });
    for (const asset of assets ?? []) {
      const prefix = `${group}/${asset.name}`;
      const { data: files } = await admin.storage.from(bucket).list(prefix, { limit: 100 });
      if (files?.length) await admin.storage.from(bucket).remove(files.map((f) => `${prefix}/${f.name}`));
    }
  }
}

async function removeDemo() {
  const names = [THURSDAY_CLUB.name, SUNDAY_HIKERS.name];
  const { data: groups } = await admin.from("groups").select("id").in("name", names);
  for (const group of groups ?? []) {
    await removeFiles(group.id);
    await sql`delete from public.groups where id = ${group.id}`;
  }
  await sql`delete from auth.users where email like ${"%@" + DOMAIN}`;
}

// --- Building a group --------------------------------------------------------------------------

async function buildGroup(spec: GroupSpec, people: Record<Key, Person>) {
  const memberKeys = Object.keys(spec.roles) as Key[];
  const members = memberKeys.map((key) => people[key]);
  const owner = people[memberKeys.find((key) => spec.roles[key] === "owner")!];

  const created = await admin
    .from("groups")
    .insert({ name: spec.name, description: spec.description, created_by: owner.id })
    .select("id")
    .single();
  if (created.error) throw created.error;
  const group: string = created.data.id;

  const joined = await admin
    .from("group_members")
    .insert(memberKeys.map((key) => ({ group_id: group, user_id: people[key].id, role: spec.roles[key] })));
  if (joined.error) throw joined.error;

  // Past weeks: the round, its approved proposal, the finished event, who came, the photos.
  for (const past of spec.past) {
    const organizer = people[past.by];
    const weekStart = mondayOf(past.at);
    const startsAt = await instant(past.at);
    const weekStartsAt = await instant(`${weekStart} 00:00`);
    const weekEndsAt = await instant(`${addDays(weekStart, 7)} 00:00`);
    const deadline = new Date(weekStartsAt.getTime() + 44 * 3_600_000);
    const endsAt = new Date(startsAt.getTime() + 2.5 * 3_600_000);

    const [{ id: round }] = await sql`
      insert into public.weekly_rounds (group_id, week_start, starts_at, ends_at, organizer_id, original_organizer_id, status, proposal_deadline, attempts, closed_at, created_at)
      values (${group}, ${weekStart}, ${weekStartsAt}, ${weekEndsAt}, ${organizer.id}, ${organizer.id}, 'approved', ${deadline}, 1, ${weekEndsAt}, ${weekStartsAt})
      returning id`;
    const [{ id: proposal }] = await sql`
      insert into public.activity_proposals (group_id, round_id, author_id, attempt, status, title, description, starts_at, ends_at, location, cost_per_person, currency, category, created_at, submitted_at, decided_at)
      values (${group}, ${round}, ${organizer.id}, 1, 'approved', ${past.title}, ${past.description}, ${startsAt}, ${endsAt}, ${past.location},
              ${past.cost ?? null}, ${past.cost ? "CHF" : null}, ${past.category}, ${weekStartsAt}, ${weekStartsAt}, ${deadline})
      returning id`;
    const [{ id: event }] = await sql`
      insert into public.events (group_id, round_id, proposal_id, organizer_id, title, description, starts_at, ends_at, location, cost_per_person, currency, status, completed_at, created_at)
      values (${group}, ${round}, ${proposal}, ${organizer.id}, ${past.title}, ${past.description}, ${startsAt}, ${endsAt}, ${past.location},
              ${past.cost ?? null}, ${past.cost ? "CHF" : null}, 'completed', ${endsAt}, ${deadline})
      returning id`;

    const came: Person[] = [];
    for (const key of memberKeys) {
      const status = past.missed?.includes(key) ? "missed" : past.excused?.includes(key) ? "excused" : "attended";
      if (status === "attended") came.push(people[key]);
      await sql`
        insert into public.event_attendees (event_id, user_id, status, method, updated_by, updated_at)
        values (${event}, ${people[key].id}, ${status}, ${status === "attended" ? "qr" : status === "missed" ? "manual" : null}, ${organizer.id}, ${endsAt})
        on conflict (event_id, user_id) do update set status = excluded.status, method = excluded.method`;
    }

    const captions = [...(past.photos ?? []), ...Array.from({ length: past.hiddenPhotos ?? 0 }, (_, i) => `Not for the album ${i + 1}`)];
    for (const [i, caption] of captions.entries()) {
      await addPhoto({
        group,
        event,
        uploader: came[i % came.length].id,
        category: past.category,
        caption,
        hidden: i >= (past.photos?.length ?? 0),
        at: new Date(startsAt.getTime() + (60 + i * 7) * 60_000),
      });
    }
  }

  if (spec.missedWeek) {
    const who = people[spec.missedWeek.by];
    const start = await instant(`${spec.missedWeek.monday} 00:00`);
    const end = await instant(`${addDays(spec.missedWeek.monday, 7)} 00:00`);
    await sql`
      insert into public.weekly_rounds (group_id, week_start, starts_at, ends_at, organizer_id, original_organizer_id, status, proposal_deadline, miss_reason, closed_at, created_at)
      values (${group}, ${spec.missedWeek.monday}, ${start}, ${end}, ${who.id}, ${who.id}, 'missed', ${new Date(start.getTime() + 44 * 3_600_000)}, 'organizer_failed', ${end}, ${start})`;
  }

  for (const idea of spec.ideas) {
    const id = await call<string>(people[idea.by], "save_idea", {
      p_group: group,
      p_idea: null,
      p_fields: {
        title: idea.title,
        description: idea.description,
        category: idea.category,
        location: idea.location ?? "",
        link: idea.link ?? "",
        cost_per_person: idea.cost ?? null,
        currency: idea.cost ? "CHF" : null,
      },
    });
    for (const fan of idea.fans) await call(people[fan], "toggle_idea_favorite", { p_idea: id });
  }

  // The rotation has been running since before the first activity. The job runner then
  // creates this week's round and picks its organizer, exactly as it would on a real Monday.
  const firstWeek = await instant(`${mondayOf(spec.past[0].at)} 00:00`);
  await sql`update public.groups set loop_started_at = ${new Date(firstWeek.getTime() - 86_400_000)}, shared_album_url = ${spec.album ?? null} where id = ${group}`;
  await sql`select public.run_due_jobs()`;

  const [round] = await sql<{ id: string; organizer_id: string }[]>`
    select id, organizer_id from public.weekly_rounds where group_id = ${group} and status = 'awaiting_proposal'`;
  if (!round) throw new Error(`${spec.name}: the job runner created no round for this week`);
  const organizer = members.find((m) => m.id === round.organizer_id)!;
  return { group, members, round: round.id, organizer, weekStart: (await sql<{ d: string }[]>`select week_start::text as d from public.weekly_rounds where id = ${round.id}`)[0].d };
}

async function propose(organizer: Person, round: string, fields: Record<string, unknown>): Promise<string> {
  const draft = await call<string>(organizer, "save_proposal_draft", { p_round: round, p_fields: fields });
  return call<string>(organizer, "submit_proposal", { p_proposal: draft });
}

// --- Main --------------------------------------------------------------------------------------

async function main() {
  if (process.argv.includes("--fresh")) await removeDemo();

  const existing = await admin.from("groups").select("id").eq("name", THURSDAY_CLUB.name).maybeSingle();
  if (existing.data) {
    console.log(`"${THURSDAY_CLUB.name}" already exists. Run "npm run seed:demo -- --fresh" to rebuild it.`);
    return;
  }

  const people = {} as Record<Key, Person>;
  for (const person of PEOPLE) {
    const email = `${person.key}@${DOMAIN}`;
    const created = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) throw created.error;
    const id = created.data.user.id;
    await admin.from("profiles").update({ display_name: person.name, bio: person.bio || null }).eq("id", id);
    people[person.key] = { ...person, id, client: await signIn(email) };
  }
  const mara = people.mara;

  // The Thursday Club: this week's activity is approved, and one absence request is waiting
  // for Mara's vote.
  const club = await buildGroup(THURSDAY_CLUB, people);
  const thursday = await instant(`${addDays(club.weekStart, 3)} 19:00`);
  const clubBallot = await propose(club.organizer, club.round, {
    title: "Raclette & game night",
    description: "Cheese, potatoes, pickles. Then Codenames until someone gives up.",
    starts_at: thursday.toISOString(),
    ends_at: new Date(thursday.getTime() + 3 * 3_600_000).toISOString(),
    location: "Jonas's place, Zürich",
    cost_per_person: 15,
    currency: "CHF",
    notes: "Bring a board game if you have a good one.",
    category: "food",
  });
  const voters = club.members.filter((m) => m.id !== club.organizer.id);
  // Mara votes last, and only if her vote is still needed.
  for (const voter of [...voters.filter((v) => v !== mara), ...voters.filter((v) => v === mara)]) {
    const status = await call<string>(voter, "cast_vote", { p_ballot: clubBallot, p_choice: true });
    if (status !== "open") break;
  }
  const [event] = await sql<{ id: string }[]>`select id from public.events where round_id = ${club.round}`;
  if (!event) throw new Error("This week's proposal was not approved.");

  const absent = [...club.members].reverse().find((m) => m !== mara && m.id !== club.organizer.id)!;
  const request = await call<string>(absent, "request_absence", { p_event: event.id, p_reason: "Night shift at the hospital, can't swap it." });
  const [{ ballot_id: absenceBallot }] = await sql<{ ballot_id: string }[]>`select ballot_id from public.absence_requests where id = ${request}`;
  const firstYes = club.members.find((m) => m !== mara && m !== absent)!;
  await call(firstYes, "cast_vote", { p_ballot: absenceBallot, p_choice: true });

  // Sunday Hikers: a proposal is open for voting (unless the rotation picked Mara, in which
  // case it is her turn to propose).
  const hikers = await buildGroup(SUNDAY_HIKERS, people);
  if (hikers.organizer !== mara) {
    const sunday = await instant(`${addDays(hikers.weekStart, 6)} 14:30`);
    const ballot = await propose(hikers.organizer, hikers.round, {
      title: "Sunset walk to Felsenegg",
      description: "Easy two hours. We take the cable car down in the dark.",
      starts_at: sunday.toISOString(),
      ends_at: new Date(sunday.getTime() + 3 * 3_600_000).toISOString(),
      location: "Adliswil station",
      cost_per_person: 8,
      currency: "CHF",
      category: "outdoors",
    });
    const first = hikers.members.find((m) => m !== mara && m !== hikers.organizer)!;
    await call(first, "cast_vote", { p_ballot: ballot, p_choice: true });
  }

  console.log(`Created "${THURSDAY_CLUB.name}" and "${SUNDAY_HIKERS.name}" with ${pictureCount} demo pictures.`);
  console.log(`This week: ${club.organizer.name} organizes the club; ${hikers.organizer.name} organizes the hikers.`);
  console.log(`Sign in as mara@${DOMAIN} (owner); then press Sign in without a code.`);
  console.log(`Others: ${PEOPLE.slice(1).map((p) => `${p.key}@${DOMAIN}`).join(", ")}`);
}

main()
  .then(() => sql.end())
  .catch(async (error) => {
    console.error(error);
    await sql.end();
    process.exit(1);
  });
