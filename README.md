# Next Up

A private app for friend groups. Every week one member is picked to plan an activity, the group
votes on it, and once it is approved everyone is expected to show up.

**Status: Phases 1 and 2 of 5 are built.** Groups, invitations and the whole weekly loop work:
rotation, proposals, voting, mandatory attendance with voted absences, suspensions, stats, calendar
and in-app notifications. Photos, QR check-in, push notifications, the ideas bank and the yearly
recap are later phases (see [What's next](#whats-next)).

- Design: [`docs/superpowers/specs/2026-11-11-next-up-design.md`](docs/superpowers/specs/2026-11-11-next-up-design.md)
- Original brief: [`docs/superpowers/specs/master-prompt.md`](docs/superpowers/specs/master-prompt.md)
- Phase 1 plan: [`docs/superpowers/plans/2026-11-11-phase-1-foundation.md`](docs/superpowers/plans/2026-11-11-phase-1-foundation.md)
- Phase 2 plan: [`docs/superpowers/plans/2026-11-12-phase-2-core-loop.md`](docs/superpowers/plans/2026-11-12-phase-2-core-loop.md)

## What works today

- **Invite-only sign-in.** No passwords and no public sign-up. You enter your email and get a
  6-digit code (plus a link). A code is only sent to people who already have an account, hold a
  valid invitation, or are the bootstrap owner.
- **Groups.** Create a group with a name, description, timezone (default Europe/Zurich) and
  currency (default CHF). One account can be in several groups; switch from the header.
- **Invitations.** Owners and admins create links that expire (1, 3, 7 or 30 days), can be limited
  to a number of people or tied to one email address, and can be revoked. The link is shown once;
  only its hash is stored.
- **Roles.** Owner, admin, member. Owner changes roles, removes people and transfers ownership;
  admins invite, edit settings and remove members. Sensitive changes are written to an audit log.
- **Profiles.** Name, bio and a profile picture (re-encoded on the server, location data removed,
  stored privately).
- **Privacy.** A group's data is only readable by its members. This is enforced in the database
  (Row Level Security), not just in the UI: a group you are not in looks like it does not exist.
- **Installable.** Works as a Home Screen app on iPhone (web app manifest, safe areas, dark mode).

## The weekly loop

Once an admin starts the rotation (3 members minimum), this runs by itself:

1. **Monday 08:00** (group time): one member is picked at random. Everyone gets a turn before
   anyone goes twice; the upcoming order is hidden.
2. **By Tuesday 20:00** the organizer proposes an activity (title, date, place, cost, link).
   Drafts are saved. The date can be any future day.
3. **The group votes for 48 hours.** It passes with more than half of *all* eligible members, so
   not voting counts against it. Rejected? The organizer has 24 hours for another idea.
4. **Approved: everyone is expected.** To skip, a member asks the group with a reason and the
   others vote. Approved means excused.
5. **Event day:** the organizer marks who came and closes the event (it also closes by itself a
   day later). If attendance was taken, anyone unmarked is "missed"; if not, "not verified".

Around that:

- **Volunteering.** Anyone can ask to organize the week instead; the group votes. The replaced
  organizer keeps their turn for later.
- **Swaps.** The organizer can hand the week to a member who agrees.
- **Missing the proposal deadline** pauses the organizer's vote for 1 or 2 weeks and is counted in
  the stats. The week opens for anyone to take (24 hours, no penalty for trying).
- **Moving or cancelling** an approved event needs a group vote. Small details can be edited freely.
- **Stats** per member (organized, came, excused, missed, missed proposals) are visible to the
  whole group, sorted by name, never ranked.
- **Skipping a week** (holidays) and all timings are in Group → Settings.
- **Calendar** with month and list views; any event downloads as an `.ics` file.
- **Notifications** inside the app, with an unread count on the bell.

### How it keeps running

A job inside the database (`pg_cron`, every 5 minutes) calls `run_due_jobs()`: it closes votes,
enforces deadlines, records missed weeks, closes finished events, picks the week's organizer and
sends reminders. Every step is safe to repeat. A step that fails is written to `job_failures` and
the others still run. Nobody has to open the app.

### Trying a whole week in a minute (local only)

The database has a clock offset that only the server can change, so you can jump ahead:

```bash
# jump to a moment and run the scheduled work once
psql "$DATABASE_URL" -c "insert into app_clock (id, offset_seconds) values (true, extract(epoch from ('2027-01-04 08:05+01'::timestamptz - now()))) on conflict (id) do update set offset_seconds = excluded.offset_seconds; select run_due_jobs();"
# back to real time
psql "$DATABASE_URL" -c "delete from app_clock;"
```

In production the offset stays at zero.

## Run it locally

You need Node 20+, Docker Desktop (running) and the Supabase CLI.

```bash
npm install
supabase start        # local Postgres, auth, storage and a mail inbox, all in Docker
npm run env:local     # writes .env.local from the running stack
npm run dev           # http://localhost:3210
```

**Signing in the first time.** `.env.local` sets `BOOTSTRAP_EMAIL=owner@test.dev`. Enter that
address on the sign-in page. In local development the code is fetched from the local inbox and
filled in for you, so you only press Sign in. (The inbox itself is at <http://127.0.0.1:55324>.
A deployed app never does this: it emails the code.) The bootstrap address only works while the
database has no groups. After that, everyone joins by invitation.

The app runs on port **3210**, not 3000, so it never collides with another project's dev server.

**Demo data (optional).** `npm run seed:demo` creates an invented group, "The Thursday Club", with
six fictional members. Sign in as `mara@demo.nextup.test` (the owner). Because a group then exists,
the bootstrap address stops working; run `npm run db:reset` to start empty again.

Local Supabase runs on ports 55321 (API), 55322 (database), 55323 (Studio) and 55324 (inbox), so
it does not collide with other local Supabase projects on the default 543xx ports.

## Tests

```bash
npm test            # unit + database tests against local Supabase (resets local data)
npm run test:e2e    # one browser run of the whole flow on an iPhone-sized screen
npm run typecheck
npm run lint
```

The database tests create real users and call the real database functions: group isolation,
invitations, roles, and the whole weekly loop (majority rule, rotation fairness, daylight-saving
weeks, deadlines, suspensions, volunteers, absences, attendance, the job runner). The browser tests
walk two full scenarios, including ten friends through a complete week. Running the tests pauses
the 5-minute job; `npm run db:reset` (or the end of `npm test`) switches it back on. Both test
commands refuse to run against anything but local Supabase.

## How it is built

- **Next.js (App Router), React, TypeScript, Tailwind, shadcn/ui.**
- **Supabase**: Postgres, Auth (email codes) and private Storage.
- **Rules live in the database.** Every change (create group, accept invitation, change a role...)
  is a Postgres function in `supabase/migrations/` that checks who is calling and runs in one
  transaction. Clients cannot write tables directly. Reads are filtered by Row Level Security.
  A future iOS app can call the same functions.
- **`/api/v1` routes** exist only where a server secret or image processing is needed: sending
  sign-in codes and uploading avatars.

```
supabase/migrations/   database schema, functions and access rules
src/app/               screens and API routes
src/components/        shared UI
src/lib/               code used on both client and server (validation, error messages)
src/server/            server-only code (service-role client, image processing, data loaders)
tests/                 unit and database tests
e2e/                   browser test
```

## Environment variables

| Name | Used for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase API address |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public key; everything it can do is limited by database rules |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Bypasses database rules. Never expose it to the browser |
| `NEXT_PUBLIC_APP_URL` | Base address used in invitation and sign-in links |
| `BOOTSTRAP_EMAIL` | The one address that may sign in without an invitation while no group exists |
| `MAILPIT_URL`, `DATABASE_URL` | Local only; used by tests |

## Deploying (not done yet)

The app has only been run locally. To put it online you will need:

1. A Supabase project. Run `supabase link` and `supabase db push` to apply the migrations.
2. In Supabase Auth settings: disable sign-ups, set the site URL, allow-list
   `https://<your-domain>/**` as a redirect URL (the sign-in link breaks without it), set the
   minimum interval between emails to 60 seconds, install `supabase/templates/magic_link.html` as the Magic Link email template, and configure an
   email (SMTP) provider, since the built-in one is limited to a few emails per hour.
3. A Vercel project with the variables above (your own domain for `NEXT_PUBLIC_APP_URL`, your own
   address for `BOOTSTRAP_EMAIL`).

## Known limits

- Sign-in links open in Safari, not in the installed Home Screen app. That is why the email also
  carries a code you can type into the app.
- Dark mode follows the device setting; there is no in-app switch.
- Attendance is marked by hand by the organizer for now. QR check-in comes in Phase 4.
- Notifications are in-app only for now; push to the phone comes in Phase 4.
- Loop setting changes apply from the next week; deadlines already running keep their time.
- After running the browser tests, the 5-minute job stays paused until `npm run db:reset`.
- Sign-in code requests are limited to 5 per email address and 20 per network address in 15
  minutes, and one invitation link can start at most 60 new accounts a day. The network address
  comes from the hosting proxy's `x-real-ip` / last `x-forwarded-for` entry, which is right on
  Vercel; behind a different proxy, check which header it sets.
- An account is created when a code is requested with a valid invitation, before the code is
  used. Until someone signs in, that account cannot get a code without a live invitation, and it
  is deleted after an hour if it was never used.
- Residual risk: Supabase's own auth endpoint is reachable with the public key. Someone calling
  it directly can learn whether an email has an account and can request codes for a known address
  (at most one per 60 seconds). They cannot sign in or register. Turning on CAPTCHA in the hosted
  Supabase project closes this.
- Opening an old, used invitation link shows "already used" even to someone who is in the group.
- If a person's email address is changed in Supabase directly, their profile keeps the old one.
  The app offers no way to change email yet.

## What's next

| Phase | Contents |
| --- | --- |
| 3. Memories | Photo uploads, galleries, timeline, passkey-protected hidden gallery |
| 4. Check-in and push | Rotating QR check-in, manual backup, push notifications, iPhone install guide |
| 5. Extras | Ideas bank, yearly recap, Apple Shared Album link, account export and deletion, native iOS feasibility notes |
