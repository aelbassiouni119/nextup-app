# Next Up — Design

Date: 2026-11-11
Status: awaiting owner approval

Labels used below: **[Owner]** = decided by the owner in conversation. **[Spec]** = from the owner's
master prompt. **[Call]** = the designer's decision, open to correction.

## 1. Intent

The owner's friend group does not meet because nobody proposes anything. Next Up fixes that with
pressure and fairness: every week one member is randomly picked and must propose an activity; the
group votes; once approved, everyone is expected to show up; skipping needs the group's permission;
everything lands in visible stats. Photos, timeline and recap make the result worth keeping.

Success: ten friends install it on their iPhones and the weekly loop runs by itself, without anyone
opening the app to "kick" it.

## 2. Goals, non-goals, anti-goals

Goals
- A weekly loop that runs unattended: pick organizer → proposal → vote → event → check-in → memories.
- Accountability that is visible: missed proposals, missed events and excused absences show in stats.
- Private by construction: invite-only, per-group isolation enforced in the database.
- Feels like a premium iOS app as an installable PWA; light and dark mode.

Non-goals (this build)
- Native iOS app. Only a feasibility document for proximity check-in (phase 5).
- Automatic Apple Shared Album sync. Only a stored link, share sheet export and manual import.
- Payments, chat, public profiles, group discovery.

Anti-goals (would make it a failure even if it works)
- Soft RSVP where anyone can silently opt out. **[Owner]**
- Fake capabilities: pretend NFC, a vault that is only hidden by CSS, invented recap numbers. **[Spec]**
- A static demo with mock data behind the production UI. **[Spec]**
- Leaderboards or rankings. Stats are plain per-member counts. **[Call]**

## 3. Rules that differ from the master prompt  **[Owner]**

The master prompt (sections 9 and "no punitive scoring") is overridden as follows.

### 3.1 Attendance is mandatory by default
- When a proposal is approved, every member of the vote snapshot is **expected**. There is no
  Going / Not sure / Can't RSVP.
- To skip, a member files an **absence request** with a reason. The group votes Yes/No.
- Approved → **excused**. Rejected, or no request and no check-in → **missed**.
- Per-member stats are visible to the whole group: attended, excused, missed, proposals missed.

Designer's calls on the details:
- Absence votes pass with more than 50% of eligible members, excluding the requester. **[Call]**
- The reason is visible to the group, because they vote on it. **[Call]**
- Requests can be filed until the event starts. A request still undecided when the event starts
  counts as rejected. **[Call]**
- Missing an event has no penalty beyond the stat. **[Call]**

### 3.2 Organizer who fails to propose
- Missing the proposal deadline (or the resubmission deadline after a rejection) is recorded in the
  organizer's stats and suspends their voting rights. **[Owner]**
- Suspension length is a group setting: 1 or 2 weeks, default 1. **[Call]**
- A suspended member cannot vote on proposals, volunteers or absences and is left out of the
  eligible count, so they cannot block a majority by being unable to vote. **[Call]**
- The week does not die: it opens for volunteers (first to claim takes it, no vote needed because
  there is no organizer to replace **[Call]**). If nobody claims it by the end of the week it is
  recorded as a missed week. Either way the failed organizer's turn counts as used. **[Owner]**

### 3.3 Changing or cancelling an approved event  **[Owner]**
- The organizer can freely edit small details: address, notes, links, cost.
- Changing the date or start time, or cancelling, needs a group vote (same majority rule; ballot
  kinds `event_change` and `event_cancel`).
- After a date change, approved absences stay valid and anyone may file a new request.
- A cancelled event counts against nobody: no attendance records, not a missed week.

### 3.4 Starting and skipping  **[Owner]**
- The weekly loop is off until an admin presses "Start", which requires at least 3 members. The
  first round begins the following Monday.
- An admin can skip a specific upcoming week. Skips are logged and visible to the whole group.
  A week that has already started cannot be skipped.

### 3.5 Attendance records  **[Call]**
- An event closes automatically 24 hours after it ends (or after its start plus 4 hours when no end
  time is set); the organizer or an admin can close it earlier.
- Statuses: attended, excused, missed, not verified. If no check-in session was ever started,
  everyone who is not excused is **not verified**, never missed.
- The organizer or an admin can correct a record; every correction is written to the audit log.
- The "expected" list is its own snapshot taken at approval (all active members, including
  suspended ones). It is separate from the voting snapshot.
- Phase 2 ships manual attendance marking by the organizer so stats work; QR check-in arrives in
  phase 4 and writes the same records.

### 3.6 Week boundaries  **[Call]**
- A new round starts every Monday regardless of the previous one. Rounds and events may overlap.
- A ballot still open on Monday runs to its own deadline; its round closes when it resolves.
- If the organizer met every deadline but the group rejected every proposal by the end of the week,
  the round is a missed week with no penalty for the organizer; their turn counts as used.
- An open volunteer ballot or swap request pauses the proposal deadline; it resumes with at least
  12 hours left once resolved.
- Whoever claims an abandoned week gets 24 hours to propose and no penalty if they fail.

### 3.7 What suspension covers  **[Call]**
- Suspension removes voting only. A suspended member is still expected at events, can file absence
  requests, can volunteer or claim a week, and stays in the rotation.
- It runs in calendar days from the missed deadline (7 or 14).

## 4. Everything else

All other behaviour follows the master prompt: invite-only auth and roles (3), groups and dashboard
(4), rotation and swaps (5), volunteer takeover with majority vote (6), proposals with drafts (7),
majority voting `floor(n/2)+1` on a snapshot (8), QR check-in (10), galleries (11), passkey vault
(12), Apple album link (13), timeline (14), ideas bank (15), calendar and .ics (16), notifications
(17), yearly recap (18), UI direction (19), security (22), jobs (23), tests (24), seed data (25).
The master prompt is saved next to this file as `master-prompt.md` and is the reference for any
detail not restated here; where the two disagree, this document wins.

Clarifications where the master prompt left a choice: **[Call]**
- Vote snapshot: taken when voting opens. A member who leaves or is removed is dropped from the
  snapshot and the threshold is recomputed. Members who join after it opened do not vote on it.
- Approval is immediate once Yes votes reach the threshold. Rejection is immediate once the
  threshold is mathematically unreachable, otherwise at the deadline.
- A member joining mid-cycle is appended to the remaining pool of the current cycle.
- A successful volunteer who had not yet had a turn in this cycle uses up their turn; the replaced
  organizer goes back into the remaining pool.
- Recap awards are positive only (most events organized, most photos, perfect attendance).

## 5. How it gets made

Stack **[Spec]**: Next.js App Router, React, TypeScript, Tailwind, shadcn/ui, Lucide, Supabase
(Postgres, Auth, Storage), Zod, Web Push with VAPID, WebAuthn via SimpleWebAuthn, deploy on Vercel.

Location **[Owner]**: `~/nextup-app`, a new folder. `~/next-up` belongs to someone else and must not
be read or modified.

Environment **[Owner]**: no hosted Supabase project yet. Development and all tests run against local
Supabase (Supabase CLI + Docker). Hosted setup is a documented later step: create project, paste
keys, push migrations.

Architecture **[Call]**
- **State changes live in Postgres functions.** Voting, opening/closing votes, organizer
  assignment, volunteer takeover, absence decisions, check-in confirmation are `security definer`
  functions that run in one transaction and check the caller's membership themselves. Unique
  constraints back them up (one organizer per round, one vote per member per ballot, one approved
  proposal per round, one attendance record per member per event).
- **Reads go through Row Level Security.** Every group-scoped table has policies keyed on
  membership. Tables are not writable directly by clients where a function exists.
- **One generic ballot model** for the four kinds of vote (proposal, volunteer, absence, swap is a
  two-party agreement and not a ballot): `ballots` (kind, subject, snapshot, threshold, deadline,
  outcome) and `ballot_votes`. This replaces the separate proposal_votes / volunteer_votes tables
  suggested in the master prompt; kinds stay separate by `kind`, and the one voting function is
  tested once.
- **Next.js route handlers under `/api/v1`** only for what needs server secrets or Node: WebAuthn
  verification, vault unlock sessions and hidden-media URLs, image processing on upload, QR
  challenge issue/verify, push sending, .ics, account export. A future iOS app uses the same
  Postgres functions through the Supabase client and the same `/api/v1` routes.
- **Scheduling: `pg_cron` inside Postgres**, every 5 minutes, calling one idempotent
  `run_due_jobs()` function: start rounds (Monday 08:00 group time, DST-safe via `AT TIME ZONE`),
  enforce proposal deadlines and suspensions, close ballots, expire check-in sessions, queue
  reminders. Works identically locally and hosted, and avoids Vercel's cron limits. Push delivery:
  notifications are rows in an outbox; `pg_cron` + `pg_net` pings a secret-protected
  `/api/v1/jobs/push` route that sends pending pushes. In-app notifications work without push.
- **Media**: two private buckets, `media` and `vault`. Upload goes through the server: type and
  signature check, EXIF/GPS strip, resize to display + thumbnail (sharp), HEIC converted to JPEG.
  Moving to hidden physically moves original and thumbnails to the `vault` bucket. Normal gallery
  queries cannot see vault rows (RLS requires a live unlock session row). Signed URLs: 1 hour for
  normal, 60 seconds for vault.
- **Vault**: passkey per user per device, user verification required. Unlock creates a server
  session valid 5 minutes, extended by activity, dropped on manual lock and on app background.
  A new device enrols a passkey after a fresh email sign-in plus a 24-hour wait or approval from an
  already-enrolled device; no password bypass.
- **Check-in**: `AttendanceVerifier` interface with a QR implementation: organizer screen shows a
  code rotating every 15 seconds; each code is a single-use server-issued challenge bound to the
  session; the scanning member's own signed-in session identifies them. Manual confirm by organizer
  or admin is logged with method `manual`. The UI states that QR discourages but cannot prove
  proximity.
- **First owner bootstrap**: `BOOTSTRAP_EMAIL` env var. Only that email can sign in without an
  invitation, and only while no group exists.

Design direction **[Call]**: warm neutral background, one strong accent, large rounded cards,
system font stack, bottom tab bar (Home, Calendar, Memories, Ideas, Group), safe-area aware,
reduced-motion respected. Home answers "who is organizing this week" first, then the current state
with its one main action.

## 6. Build order

1. Foundation: project, local Supabase, schema + RLS, magic-link auth, invitations, groups, roles,
   profiles, navigation shell, design system.
2. Core loop: rotation job, volunteers, proposals, ballots, absence requests, suspensions, stats,
   swaps, calendar and .ics, in-app notifications. **Must be fully working and tested before 3.**
3. Memories: uploads, gallery, event galleries, timeline, vault with passkeys.
4. Check-in and push: QR sessions, manual backup, attendance finalisation, Web Push, iOS install
   onboarding, quiet hours.
5. Extras: ideas bank, yearly recap, Apple album link and share sheet, account export/delete,
   native iOS feasibility document, polish.

Each phase ends with its tests passing: Vitest for logic and database integration (against local
Supabase), a few Playwright end-to-end flows for the scenario in master-prompt section 28.

## 7. Left to the builder

Table and column names, component structure, exact colours and type scale, animation details,
rate-limit numbers, upload size limits, the HEIC library, notification copy, seed data content.

## 8. Known limits to state in the README

- No phone-to-phone NFC tap in a web app; QR is the honest substitute.
- Passkeys may fall back to the device passcode; Face ID alone cannot be guaranteed.
- iOS push needs the app added to the Home Screen (iOS 16.4+).
- Photos already downloaded or shared cannot be protected after the fact.
- No Apple Shared Album API exists for sync; link and manual share only.
