# Next Up: project handoff

Written 16 November 2026. Repository: `~/nextup-app`, private on GitHub as `aelbassiouni119/nextup-app`.

This describes what the app is for, how it works, how it is built, what changed most recently, and what is still open. `README.md` has the setup details; `docs/superpowers/specs/2026-11-11-next-up-design.md` is the design the build follows.

## 1. The idea

Next Up is a private, invite-only app for a group of friends who want to meet every week without one person always doing the planning.

Every week the app picks one member as organizer. That person proposes an activity, the group votes, and an approved activity becomes an event everyone is expected at. Afterwards the group keeps the photos and can look back at the year.

It is a web app made for phones (iPhone first). People add it to the Home Screen; there is no App Store app.

## 2. How it works

### Groups and sign-in
- There is no public sign-up. A person gets in with an invitation link, or as the configured first owner while the app has no groups.
- Sign-in is by a 6-digit code sent by email. No passwords.
- One account can be in several groups. Roles are owner, admin and member.

### The weekly rotation
- Nothing happens until an owner or admin presses **Start** (needs at least 3 members). The first organizer is picked at the start of the following week.
- Everyone organizes once before anyone organizes twice. The order is random and members cannot see it in advance.
- Weeks start Monday 08:00 in the group's timezone. Defaults, all adjustable in group settings: 36 hours to propose (Tuesday 20:00), 48 hours to vote, 24 hours for a new idea after a rejection.
- An admin can skip an upcoming week (holidays). A skipped week counts against nobody.

### Proposing and voting
- The organizer proposes an activity: what, when, where, cost, links, notes, an optional category. They can start from an idea in the group's ideas bank.
- The group votes Yes or No. It passes with more than half of the group. Not voting counts against it.
- If the idea is rejected, the organizer gets another attempt.
- Another member can ask to organize the week instead (the group votes on it), and the organizer can ask someone to swap.

### When the organizer does not deliver
- An organizer who misses the proposal deadline gets a mark in the stats and cannot vote for 7 or 14 days (group setting).
- The week then opens for volunteers, who have 24 hours and no penalty if it does not work out. If nobody takes it, the week is missed and the turn still counts as used.

### Events and attendance
- An approved proposal becomes an event. **Attendance is mandatory.**
- A member who cannot come sends an absence request with a reason. The group votes on it. Approved means excused; otherwise not coming is recorded as missed in the stats.
- Changing the date or time of an approved event, or cancelling it, also needs a group vote.
- At the event the organizer opens a check-in screen that shows a QR code and a 6-digit code. The code changes every few seconds and works once. Members scan or type it. The organizer can also mark people by hand.

### Memories
- Members upload photos to an event. Finished events appear on the Memories timeline, with search and a year filter.
- A photo can be moved to the **hidden gallery**. It opens only with a passkey (Face ID, Touch ID or device passcode) and locks itself again after 2 minutes. Adding a further device needs approval from an existing one or a 24-hour wait.
- The group can store a link to its Apple Shared Album. The app can open the album but cannot read or sync it.
- A yearly recap shows the year in slides (activities, attendance, awards) and never includes hidden photos.

### Everything else
- Ideas bank: anyone saves ideas and favourites them; the organizer can use one for their week.
- Calendar with month and agenda views, and "Add to calendar" for events.
- Notifications in the app, and optional push to the phone with quiet hours.
- Stats per member: organized, attended, excused, missed, proposals missed.
- Profile: download your data, delete your account.

## 3. How it is built

- **Next.js 16** (App Router), React 19, TypeScript, Tailwind 4 with shadcn components.
- **Supabase**: Postgres, Auth, Storage. Local development runs the full Supabase stack in Docker.
- **Rules live in the database.** Every change (propose, vote, check in, move a photo) is one SQL function that checks permissions and locks the group. Row-level security decides who can read what. The screens are thin.
- **Scheduled work runs inside the database** every five minutes (`run_due_jobs`): closing votes, enforcing deadlines, starting weeks, finishing events, reminders. It does not depend on anyone having the app open.
- **Photos** are re-encoded on upload (metadata removed) into an original, a display copy and a thumbnail. Normal and hidden photos are in separate private buckets.
- **Push** uses Web Push. Passkeys use WebAuthn.

Where things are:

| Path | What |
|---|---|
| `supabase/migrations/` | Schema, access rules and all business logic, 21 migrations |
| `src/app/(app)/g/[groupId]/` | The group screens: Home, week, propose, events, calendar, memories, ideas, group |
| `src/app/api/v1/` | Server routes: sign-in, uploads, check-in codes, push, account |
| `src/server/` | Server-only code: auth, photos, hidden gallery, push, account |
| `src/components/` | Shared interface parts |
| `tests/` | Unit and database tests (Vitest) |
| `e2e/` | Browser scenarios (Playwright) |
| `scripts/` | Local setup, demo data, phone mode, deployment check |
| `docs/` | Design, phase plans and ledgers, account-deletion policy, native iOS research |

## 4. Running it

Docker must be running. Local Supabase for this project uses ports 55321 to 55324; the app uses 3210.

```sh
cd ~/nextup-app
npm run dev            # http://localhost:3210
npm run dev:phone      # same, reachable from a phone on the same Wi-Fi; prints the address and a QR code
npm run seed:demo      # creates two demo groups; add "-- --fresh" to rebuild them
```

Sign in as `mara@demo.nextup.test` and press **Sign in without a code**. That button exists only in local development. The Group screen has an "act as" dropdown to become another demo member.

Over plain HTTP on the phone, passkeys, push, camera scanning and a proper Home Screen install do not work. Browsers require HTTPS for them, so they need a deployment.

Checks:

```sh
npm test               # unit and database tests; wipes the local database
npm run test:e2e       # browser scenarios on their own server (port 3211); also wipes it
npm run typecheck && npm run lint
npm run preflight      # checks a deployment's configuration
```

Run `npm run seed:demo -- --fresh` after the tests to get the demo back.

## 5. Latest changes (16 November 2026)

All merged into `main`.

- **Local sign-in without a code** and **phone mode** (`npm run dev:phone`).
- **Demo data**: two invented groups with a year of activities, attendance, generated pictures, ideas, a live week, an open absence vote and an open proposal vote.
- **Wording pass**: plainer sentences across the screens. The earlier wording is tagged `before-unslop`.
- **New look**: ivory and pine palette with a citrus accent, floating icon tab bar, logo, light/dark switch in the header, new app icons.
- **Home**: vote buttons on the voting card and a strip of recent memories.
- **Proposal form**: essentials first, the rest under "More details"; typing is kept on the device and restored after a reload.
- **Safety**: change requests coming from another website are refused.
- **`npm run preflight`** for checking deployment configuration.

The look, the Home changes and the proposal form ideas come from a comparison with a second build of the same app in `~/next-up`. That folder is a separate project and must not be modified from here.

## 6. State of verification

- Unit and database tests: 440 of 440 pass.
- Browser scenarios: 5 of 8 passed on the last run. The weekly loop, photos and push scenarios failed. The WebKit test browser could not click the sign-in buttons; the same check also fails on commits from before these changes, and Chromium clicks fine. The cause is not found. The machine was heavily loaded at the time (a stuck `git` process, PID 26583).
- The reworked proposal form has not been seen in a browser yet.
- Nothing has been tried on a real phone over HTTPS: passkeys, push delivery, camera scanning, the share sheet, Home Screen install.
- Nothing is deployed.

## 7. Open decisions and known gaps

- **First passkey**: an account's first passkey needs no 24-hour wait, so someone who controls the mailbox of a member who never set up the hidden gallery can open it at once. Recommended: require the wait for the first passkey too.
- **Notification texts** are inside database functions and still have the earlier wording.
- **Demo pictures** are generated colour tiles, not photos.
- Smaller deferred items are listed per phase in `docs/superpowers/plans/*-ledger.md`.

## 8. Next steps

1. Find out why the WebKit browser tests cannot click, and get all 8 scenarios passing again.
2. Look at the proposal form and the new screens on a phone and fix what stands out.
3. Deploy: hosted Supabase project, Vercel project, email sending, push keys. Choose the final domain first, because passkeys are tied to it. Run `npm run preflight` against the configuration.
4. Test on a real iPhone over HTTPS: sign-in by email, passkeys, push, camera check-in, Home Screen install.
5. Settle the first-passkey decision.
