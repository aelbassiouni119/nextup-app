# Next Up

A private app for friend groups. Every week one member is picked to plan an activity, the group
votes on it, and once it is approved everyone is expected to show up.

**Status: all five phases are built and run locally. Nothing is deployed yet**, and nothing has
been tried on a real iPhone (see [Known limits](#known-limits)). Groups, invitations, the whole
weekly loop, photos with a memory timeline and a passkey-protected hidden gallery, QR check-in,
push notifications, the ideas bank, the yearly recap, the Apple album link, and data export and
account deletion work.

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

## Photos and memories

- **Uploading.** Any member adds photos to an activity or to the group in general: several at
  once, from the photo library or the camera, with progress per file and a retry button. JPEG,
  PNG, WebP and iPhone HEIC are accepted (up to 25 MB each). The server re-encodes every photo,
  which removes location and camera data, and stores a full-size copy, a screen-size copy and a
  thumbnail. Large photos are scaled down in the browser first.
- **Gallery and viewer.** A grid that opens full screen with swipe and pinch zoom. From there:
  download, edit the caption, attach to an activity, ask for removal, delete (your own photos;
  owner and admins any).
- **Memory timeline.** Every finished activity with a cover photo, who came and how many photos;
  filter by year, search by name or place.
- **Storage is private.** Files are in private buckets and reached only through links that expire
  (1 hour for normal photos). Someone outside the group cannot get a link.

### The hidden gallery

Each group has a second, shared gallery that needs a fresh device check to open, so that someone
holding your unlocked phone cannot browse it.

- Any member can move a photo there ("Move to hidden") or back. Moving changes where the file is
  stored, so links handed out before stop working.
- **Unlocking** uses a passkey on the device. On an iPhone that normally means Face ID, but the
  phone may fall back to its passcode: the app cannot force face recognition alone.
- The server verifies every unlock. An unlock lasts 5 minutes, extends while you browse (30 minutes
  at most), and applies only to the device that did it. The gallery also locks when you tap Lock,
  after 2 minutes idle, or when the app goes to the background.
- While locked, nothing about the contents is shown or sent: no counts, thumbnails or captions.
  Hidden photos never appear in timeline covers or photo counts for people who have not unlocked.
- **The first device** of an account is set up with one device check, within 10 minutes of
  signing in on that device. **Every later device** (also after all earlier ones were removed)
  needs a request that you approve from a device that already works, or 24 hours of waiting; you
  are notified in the app about every request and every device added. Devices are listed in your
  profile and can only be removed from a device that has just unlocked.
- **What this cannot stop:** if someone gets into the email account of a member who never set up
  any device, they can sign in and set up the first one. For members who have a device, they
  would have to wait 24 hours, during which the member is told.
- **Removal requests.** "Ask to remove" on a photo goes to the owner and admins, who see the
  photo and the reason under Group → Photo removal requests and can delete it or keep it.
- Limits worth knowing: copies already downloaded or shared elsewhere cannot be protected
  afterwards, and passkeys are tied to the site address, so they must be set up again if the app
  moves to a different domain.

## Check-in

On the day, from an hour before the start, the organizer opens **Start check-in**. Their screen
shows a QR code with six digits under it; the code changes every few seconds and works once.

- Members open the event on their own phone and tap **Scan code** (uses the camera), or type
  the six digits. Scanning with the phone's Camera app works too: it opens a page with one
  "Check in" button.
- Both phones confirm: the member sees "You're checked in", and the organizer's list shows them
  within a few seconds.
- A member can only check in themself, only if they are on the event's list, and only while
  check-in is open. Someone excused is told so and stays excused.
- The organizer can still mark people by hand (for a phone that won't scan).
- When the event is closed after a check-in, everyone who did not check in counts as missed.
- "My attendance" (Group tab) shows your own record.

What it is not: a tap between phones, and not proof of being in the room. A web app cannot use
NFC between iPhones. A rotating code makes checking in from elsewhere awkward (someone would
have to relay a fresh code every few seconds); it cannot rule it out.

## Push notifications

Everything in the in-app notification list can also arrive as a push notification.

- **Turning it on:** Profile → Notification settings → "Turn on notifications on this device".
  The phone asks for permission once, after that tap.
- **iPhone:** push only works when Next Up was added to the Home Screen from Safari (iOS 16.4 or
  later). The settings screen shows the four steps when it detects an iPhone that is not installed.
- **Settings:** switch push off entirely, mute groups of notifications (votes and proposals,
  reminders, rotation changes), and set quiet hours in your timezone. During quiet hours nothing
  is pushed; it arrives when they end, unless it is by then more than 12 hours old.
- Security notices (a new device for the hidden gallery, a photo removal request to an admin)
  cannot be muted.
- Nothing is pushed for photo uploads, and a push never contains anything from the hidden gallery.
- **Local setup:** `npm run push:setup` creates the keys and tells the local database where to
  trigger delivery; restart `npm run dev` afterwards. Running the tests clears that setting, so
  run it again after `npm test`.

How delivery works: every minute the database checks whether anything is waiting and, if so,
calls the app's delivery endpoint (protected by a shared secret). The endpoint sends each
notification to the person's devices once, removes devices the push service reports as gone, and
retries passing failures up to three times.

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

## Ideas, recap, album link, your data

- **Ideas bank.** Anyone saves activity ideas (what, where, link, cost, kind) and marks
  favourites. Saving an idea tells nobody and starts no vote. This week's organizer can tap
  **Use for this week** to start their proposal from an idea.
- **Yearly recap.** For every year with at least one finished activity: a deck of slides with
  the real numbers (activities, organizers, busiest month, attendance, kinds, photos) and
  positive awards only (Adventure Planner, Always There, Photographer, Idea Machine; ties share).
  It never shows or counts a hidden photo. In January the group is told once that last year's
  recap is ready. The last slide shares a summary card (numbers and awards, no photos).
- **Apple Shared Album.** Admins can store the link to the group's album; everyone gets an
  **Open Apple Shared Album** button. It is only a link: Apple offers no way for an app like this
  to read or sync a Shared Album. Normal photos have a **Share** button that opens the phone's
  share sheet (from there: "Add to Shared Album"). Hidden photos have no Share button.
- **Your data.** Profile → **Download my data** (one JSON file with what you wrote or what is
  about you alone) and **Delete account** (type your email to confirm). What deletion removes and
  what stays is in [docs/account-deletion-policy.md](docs/account-deletion-policy.md).
- **Native iPhone app.** Not built. [docs/native-ios-roadmap.md](docs/native-ios-roadmap.md)
  records what one could add (proximity check-in, push without installing) and what Apple's
  frameworks allow.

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
cover seven scenarios (sign-in and groups, ten friends through a complete week, photos, the
hidden gallery with a simulated passkey, check-in, push settings, and the extras: ideas, recap in
dark mode, album link, data export, account deletion) and fail on any browser error. Running the tests pauses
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

4. Push: generate keys, set the four push variables, and insert the delivery URL and secret into
   the `job_config` table (`scripts/push-setup.ts` shows the two rows).
5. Check that `pg_cron` and `pg_net` are enabled in the Supabase project (the migrations expect
   them), and that the storage host allows the app's domain to fetch files (used by photo Share).
6. Passkeys are bound to the domain: choose the final domain before members set up the hidden
   gallery, because passkeys made on one domain do not work on another.

## Known limits

- Nothing has been deployed or tried on a real iPhone yet. Untested on real devices: passkeys,
  push delivery, camera QR scanning, the share sheet (photo and recap card), Home Screen install.
- The first passkey of an account can be added right after signing in by email. Whoever controls
  the mailbox of a member who never set up the hidden gallery can therefore open it. Later
  devices need an already-trusted device or a 24-hour wait.
- The recap is computed live: deleting an account removes that person's attendance from past
  years' numbers.
- Sharing a photo fetches the full-size copy first; on a slow connection the share sheet takes a
  moment to appear, and iOS may then refuse it because the tap is too long ago (the photo is
  downloaded instead).

- Sign-in links open in Safari, not in the installed Home Screen app. That is why the email also
  carries a code you can type into the app.
- Dark mode follows the device setting; there is no in-app switch.
- Uploads pass through the app server. On hosts with a small request limit (Vercel: about 4.5 MB)
  photos the browser cannot shrink itself, such as HEIC outside Safari, may be refused.
- The simulated-passkey browser test runs in Chromium; on a real iPhone the passkey flow has not
  been tried yet.
- Push delivery to a real phone has not been tried yet: the automated tests cover the delivery
  logic with a stand-in for the push service, and the settings screen in a headless browser
  (which always reports notifications as blocked). Camera scanning of the QR code is likewise
  untested on a real phone; typing the six digits is tested end to end.
- For push on a deployment: set the four push variables, and insert the delivery URL and secret
  into the `job_config` table (see `scripts/push-setup.ts` for the two rows).
- Loop setting changes apply from the next week; deadlines already running keep their time.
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
