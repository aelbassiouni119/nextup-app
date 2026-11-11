# Next Up

A private app for friend groups. Every week one member is picked to plan an activity, the group
votes on it, and once it is approved everyone is expected to show up.

**Status: Phase 1 of 5 (Foundation) is built.** You can sign in, create groups, invite people and
manage members. The weekly rotation, voting, photos, check-in and notifications are later phases
(see [What's next](#whats-next)).

- Design: [`docs/superpowers/specs/2026-11-11-next-up-design.md`](docs/superpowers/specs/2026-11-11-next-up-design.md)
- Original brief: [`docs/superpowers/specs/master-prompt.md`](docs/superpowers/specs/master-prompt.md)
- Phase 1 plan: [`docs/superpowers/plans/2026-11-11-phase-1-foundation.md`](docs/superpowers/plans/2026-11-11-phase-1-foundation.md)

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

## Run it locally

You need Node 20+, Docker Desktop (running) and the Supabase CLI.

```bash
npm install
supabase start        # local Postgres, auth, storage and a mail inbox, all in Docker
npm run env:local     # writes .env.local from the running stack
npm run dev           # http://localhost:3000
```

**Signing in the first time.** `.env.local` sets `BOOTSTRAP_EMAIL=owner@test.dev`. Enter that
address on the sign-in page, then open the local inbox at <http://127.0.0.1:55324> to read the
code. The bootstrap address only works while the database has no groups. After that, everyone
joins by invitation.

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

The database tests create real users and call the real database functions; they check group
isolation, invitation rules (including two people racing for one link) and role rules. Both test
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
| 2. Core loop | Weekly organizer rotation, volunteers, proposals, majority voting, mandatory attendance with voted absence requests, voting suspension for organizers who miss the deadline, stats, calendar, in-app notifications |
| 3. Memories | Photo uploads, galleries, timeline, passkey-protected hidden gallery |
| 4. Check-in and push | Rotating QR check-in, manual backup, push notifications, iPhone install guide |
| 5. Extras | Ideas bank, yearly recap, Apple Shared Album link, account export and deletion, native iOS feasibility notes |
