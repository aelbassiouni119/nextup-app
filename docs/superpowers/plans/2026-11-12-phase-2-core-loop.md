# Next Up — Phase 2: Core Weekly Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The weekly loop runs unattended: an organizer is picked every week, proposes an activity, the group votes, the approved event expects everyone, absences are voted on, missed proposals cost voting rights, and all of it shows in stats, the calendar and an in-app notification list.

**Architecture:** Same as Phase 1: every state change is a `security definer` Postgres function; reads go through RLS. One generic ballot engine serves all five kinds of vote. One idempotent `run_due_jobs()` function, scheduled by `pg_cron` every 5 minutes, advances everything time-based. All time comparisons go through one clock function so tests can move time.

**Tech Stack:** As Phase 1, plus Postgres extensions `pg_cron` 1.6 (already available locally) and the `ics` text format written by hand (no library).

**Spec:** `docs/superpowers/specs/2026-11-11-next-up-design.md` (sections 3.1–3.7 win over everything) and `docs/superpowers/specs/master-prompt.md` sections 4–9, 16, 17 (in-app part only), 20, 21, 23, 24.

Out of scope here (later phases): photos and vault (3), QR check-in and Web Push, quiet hours, notification preferences (4), ideas bank, recap (5).

## Global Constraints

- Everything in Phase 1's Global Constraints still applies (work only in `~/nextup-app`, never touch `~/next-up`, exact versions, RLS on every table, definer functions check the caller, error codes via `raise exception using errcode='P0001'`, commit trailer).
- Majority rule everywhere: `threshold = floor(voter_count / 2) + 1`, counted over the ballot's voter snapshot, never over votes cast.
- No code calls `now()` for a business decision. Use `public.app_now()`. (`created_at` defaults may stay `now()`.)
- The clock offset lives in a one-row table that only the service role can write. It exists so tests and local demos can move time; in production it stays 0. The README says so.
- Every function that changes rounds, ballots, events or membership of a group starts with `perform public.lock_group(p_group)`.
- Suspended members cannot vote and are not in new voter snapshots; they stay expected at events, stay in the rotation, and may volunteer, claim, and file absence requests.
- Nothing punishes beyond: a visible stat, and voting suspension for a missed proposal deadline.
- Defaults (group settings, admin-editable): week starts Monday 08:00 group time; proposal deadline 36 h after week start (Tuesday 20:00); voting 48 h; resubmission 24 h; claim window 24 h; suspension 7 days (or 14); event reminders 24 h and 2 h before.
- Copy fixed by the spec: rejected proposal message to the organizer is exactly `Not this one. Time for another idea.`; volunteer button is `Let me organize this week`.
- Local migrations continue the numbering: `0005_…` onward. Phase 1 migrations are not edited.

## Review Focus

1. A voter leaves or is removed while a ballot is open: they drop out of the snapshot, the threshold is recomputed, and the ballot resolves at once if the remaining Yes votes now reach it. (Task 8)
2. The week containing a daylight-saving change (Europe/Zurich, Monday 29 March 2027): the round starts at 08:00 local time, once. (Task 3)
3. The organizer leaves or is removed during their own week: the week opens for volunteers and nobody is suspended. (Task 8)
4. A proposal whose start is in the past, or whose end is before its start: refused with `invalid_input`; a draft with missing fields saves but cannot be submitted. (Task 4)
5. A ballot whose snapshot is empty (for example an absence request in a group where every other member is suspended): it fails immediately instead of hanging open. (Task 1)

## File Structure

```
supabase/migrations/0005_clock_ballots.sql      clock, group settings, ballots engine, suspensions table
supabase/migrations/0006_notifications.sql      notifications table + functions
supabase/migrations/0007_rotation.sql           cycles, entries, rounds, start/skip, round creation
supabase/migrations/0008_proposals.sql          proposals, events, attendees, proposal outcomes
supabase/migrations/0009_accountability.sql     deadlines, suspension, claim, week end, stats
supabase/migrations/0010_volunteers.sql         volunteer requests, swaps, organizer replacement
supabase/migrations/0011_events.sql             absence, change/cancel, attendance, completion
supabase/migrations/0012_jobs.sql               membership triggers, run_due_jobs, reminders, pg_cron
supabase/migrations/0013_loop_settings.sql      update_loop_settings
tests/db/loop.ts                                helpers: clock, group of N, run jobs, shortcuts
tests/db/{ballots,notifications,rotation,proposals,accountability,volunteers,events,jobs}.test.ts
src/server/data/loop.ts                         dashboard/round/event/rotation/stats loaders
src/lib/loop-types.ts, src/lib/format.ts        shared types; date, countdown and money formatting
src/lib/ics.ts + tests/unit/ics.test.ts         calendar file text
src/components/loop/*                           organizer card, state card, ballot bar, vote buttons, countdown
src/app/(app)/g/[groupId]/page.tsx              dashboard (replaces the Phase 1 empty state)
src/app/(app)/g/[groupId]/week/page.tsx         this week: proposal, votes, volunteers, swap, history
src/app/(app)/g/[groupId]/propose/page.tsx      proposal form with drafts
src/app/(app)/g/[groupId]/events/[eventId]/page.tsx
src/app/(app)/g/[groupId]/rotation/page.tsx
src/app/(app)/g/[groupId]/group/stats/page.tsx
src/app/(app)/g/[groupId]/group/settings/…      loop settings, start, skip week
src/app/(app)/g/[groupId]/calendar/page.tsx     month + agenda
src/app/(app)/notifications/page.tsx
src/app/api/v1/events/[eventId]/ics/route.ts
e2e/loop.spec.ts
```

---

### Task 1: Clock, group settings and the ballot engine

**Files:** `supabase/migrations/0005_clock_ballots.sql`, `tests/db/loop.ts`, `tests/db/ballots.test.ts`.

**Interfaces — Produces:**

```
app_clock(id boolean pk default true check (id), offset_seconds bigint not null default 0)   -- one row; no client access
app_now() returns timestamptz        -- now() + offset; stable; executable by everyone
groups += loop_started_at timestamptz, week_start_dow int default 1 (1..7, ISO), week_start_time time default '08:00',
          proposal_deadline_hours int default 36 (1..120), voting_hours int default 48 (1..168),
          resubmit_hours int default 24 (1..72), suspension_days int default 7 check in (7,14)
member_suspensions(id uuid pk, group_id, user_id, reason text, round_id uuid null, starts_at, ends_at)
ballots(id uuid pk, group_id, kind text in ('proposal','volunteer','absence','event_change','event_cancel'),
        subject_id uuid not null, opened_by uuid, opens_at, closes_at, threshold int,
        status text in ('open','passed','failed','cancelled') default 'open', closed_at, payload jsonb default '{}')
ballot_voters(ballot_id, user_id, pk)           -- the snapshot
ballot_votes(ballot_id, user_id, choice boolean, updated_at, pk)
```

- `is_suspended(p_group uuid, p_user uuid) returns boolean` — an unexpired suspension exists at `app_now()`.
- `open_ballot(p_group uuid, p_kind text, p_subject uuid, p_closes_at timestamptz, p_exclude uuid default null, p_payload jsonb default '{}') returns uuid` — internal. Snapshot = current members, minus suspended, minus `p_exclude`. Sets threshold. Empty snapshot → status `failed` immediately and the outcome hook runs.
- `cast_vote(p_ballot uuid, p_choice boolean) returns text` — client-callable; returns the ballot status after the vote. Errors: `not_a_voter` (not in snapshot), `voting_closed` (not open or past `closes_at`), `suspended`. Upserts the vote, then `evaluate_ballot`.
- `evaluate_ballot(p_ballot uuid, p_final boolean default false) returns text` — internal. Passed when yes ≥ threshold; failed when `voters − no < threshold`, or when `p_final` and not passed. On resolution sets status/closed_at and calls `apply_ballot_outcome(p_ballot)`.
- `apply_ballot_outcome(p_ballot uuid)` — internal dispatcher on `kind`; this task creates it with no branches; Tasks 4, 6, 7 add theirs with `create or replace`.
- `cancel_ballot(p_ballot uuid)` — internal; open → cancelled, no outcome hook.
- `drop_voter(p_group uuid, p_user uuid)` — internal; removes the user from every open ballot's snapshot and votes in that group, recomputes thresholds, re-evaluates each.
- RLS: `ballots`, `ballot_voters`, `ballot_votes`, `member_suspensions` selectable by group members. Individual votes are visible to members (the group is small and votes are not secret).
- `tests/db/loop.ts`: `setClock(iso: string)`, `resetClock()`, `groupOf(n: number): Promise<{ group: string; users: TestUser[] }>` (users[0] owner), `openTestBallot(group, kind?, exclude?) : Promise<string>` (calls `open_ballot` via `sql` with a random subject), `ballot(id)` (row via admin), `suspend(group, user, days)`.

- [ ] **Step 1: Write `tests/db/ballots.test.ts`**

```ts
test('five Yes votes approve in a nine-person group', …  // 5 cast_vote(true) → last returns 'passed'
test('four Yes votes do not', …                           // status stays 'open', threshold === 5
test('abstentions are not Yes: 4 yes + 0 no at the deadline fails', … // setClock past closes_at; evaluate via run of close → 'failed'
test('a ballot fails early once Yes can no longer reach the threshold', … // 9 voters, 5 No → 'failed'
test('a member can change their vote while voting is open', …  // yes→no updates one row, count unchanged
test('a second vote by the same member does not add a vote', … // ballot_votes has 1 row for them
test('a non-member cannot vote → not_a_voter', …
test('a member who joined after the ballot opened cannot vote → not_a_voter', …
test('voting after the deadline is refused → voting_closed', …
test('voting on a resolved ballot is refused → voting_closed', …
test('suspended members are left out of the snapshot and cannot vote → suspended', … // 9 members, 2 suspended → 7 voters, threshold 4
test('the excluded user is not a voter', …
test('an empty snapshot fails immediately', …             // group of 2, other member suspended, exclude self
test('threshold for 1,2,3,10 voters is 1,2,2,6', …
test('clients cannot write ballots or votes directly, or call the internal functions', …
test('members of another group cannot read or vote on the ballot', …
```

- [ ] **Step 2:** `npm test` → the new file fails (relations missing).
- [ ] **Step 3:** Write the migration; `npm run db:reset`.
- [ ] **Step 4:** `npm test` → all pass.
- [ ] **Step 5:** Commit `feat: clock, group loop settings, ballot engine`.

---

### Task 2: In-app notifications

**Files:** `supabase/migrations/0006_notifications.sql`, `tests/db/notifications.test.ts`.

**Interfaces — Produces:**

```
notifications(id uuid pk, user_id → profiles cascade, group_id → groups cascade, kind text, title text, body text,
              link text, dedupe_key text, created_at default now(), read_at timestamptz,
              unique (user_id, dedupe_key))
```

- `notify(p_user uuid, p_group uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text) returns void` — internal; `on conflict do nothing`.
- `notify_group(p_group uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text, p_except uuid default null) returns void` — internal; every current member except `p_except`.
- `mark_notifications_read(p_ids uuid[] default null) returns int` — client; null marks all of the caller's.
- RLS: select where `user_id = auth.uid()`. No client writes.
- Links are app paths (`/g/<group>/week`, `/g/<group>/events/<id>`).
- Kinds used in this phase: `organizer_selected`, `proposal_deadline_soon`, `proposal_submitted`, `vote_reminder`, `proposal_approved`, `proposal_rejected`, `volunteer_requested`, `volunteer_result`, `rotation_changed`, `week_open`, `week_missed`, `suspended`, `absence_requested`, `absence_result`, `event_change_requested`, `event_change_result`, `event_reminder`, `swap_requested`.

- [ ] **Step 1: tests**

```ts
test('notify_group reaches every member except the excluded one', …
test('the same dedupe key is delivered once', …            // call twice → 1 row per user
test('a user reads only their own notifications', …
test('mark_notifications_read marks only the caller\'s rows and returns the count', …
test('clients cannot insert notifications or call notify', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: in-app notifications`.

---

### Task 3: Rotation, starting the loop, weekly round creation

**Files:** `supabase/migrations/0007_rotation.sql`, `tests/db/rotation.test.ts`. Extend `tests/db/loop.ts` with `startLoop(group, owner)`, `runJobsAt(iso)` (sets the clock then calls `start_due_rounds()` here; Task 8 switches it to `run_due_jobs()`), `currentRound(group)`.

**Interfaces — Produces:**

```
rotation_cycles(id uuid pk, group_id, number int, started_at, completed_at, unique(group_id, number))
rotation_entries(cycle_id, user_id, position double precision default random(),
                 status text in ('pending','done','removed') default 'pending', round_id uuid, pk(cycle_id, user_id))
skipped_weeks(group_id, week_start date, created_by, created_at, pk(group_id, week_start))
weekly_rounds(id uuid pk, group_id, week_start date, starts_at timestamptz, ends_at timestamptz,
              cycle_id, original_organizer_id uuid, organizer_id uuid null,
              status text in ('awaiting_proposal','voting','approved','abandoned','missed'),
              proposal_deadline timestamptz, claimed boolean default false, attempts int default 0,
              miss_reason text null in ('organizer_failed','all_rejected','unclaimed'), closed_at,
              unique(group_id, week_start))
```

- `week_bounds(p_group uuid, p_at timestamptz) returns table(week_start date, starts_at timestamptz, ends_at timestamptz)` — internal. The latest week whose `starts_at ≤ p_at`, where `starts_at = (date + week_start_time) at time zone groups.timezone` for the date with ISO weekday `week_start_dow`; `ends_at` is the same computation 7 days later (so a DST week is 167 or 169 hours).
- `start_loop(p_group uuid) returns void` — owner/admin; `too_few_members` under 3 members; `already_started` if set. Sets `loop_started_at = app_now()`. Audit `loop.started`.
- `skip_week(p_group uuid, p_week_start date) returns void` — owner/admin; the week must be a valid future week start (`invalid_input` otherwise; `week_already_started` if its `starts_at ≤ app_now()`). Audit `week.skipped`. `unskip_week` mirrors it.
- `pick_organizer(p_group uuid) returns table(cycle_id uuid, user_id uuid)` — internal. Uses the open cycle or creates the next one with an entry (random `position`) per current member. Returns the `pending` entry with the lowest position whose user is still a member; if the cycle has none left, marks it completed and starts a new one. Marks the chosen entry `done`.
- `start_due_rounds() returns int` — internal. For every group with `loop_started_at` set: take `week_bounds(app_now())`; skip if `starts_at ≤ loop_started_at`, if the week is in `skipped_weeks`, or if a round for `week_start` exists. Otherwise lock the group, re-check, insert the round (`awaiting_proposal`, `proposal_deadline = starts_at + proposal_deadline_hours`), and `notify` the organizer (`organizer_selected`, dedupe `round:<id>:selected`) and the rest of the group.
- Trigger on `group_members` insert: add a `pending` entry to the group's open cycle if there is one.
- `rotation_overview(p_group uuid) returns jsonb` — client, members only: `{ current: {round, organizer}, done: [user_id…], remaining: [user_id…] (unordered: sorted by user id, never by position), history: [{week_start, organizer_id, original_organizer_id, status}] }`.
- RLS: members can select `weekly_rounds`, `rotation_cycles`, `skipped_weeks`. `rotation_entries` has **no** select policy for clients (the order is the surprise); clients learn done/remaining only through `rotation_overview`.

- [ ] **Step 1: tests**

```ts
test('start_loop needs three members → too_few_members', …
test('only an owner or admin can start the loop → forbidden', …
test('no round is created for the week in which the loop was started', …
test('the first round appears at Monday 08:00 group time and not a minute earlier', …  // 07:59 → 0, 08:00 → 1
test('every member organizes once before anyone repeats', …       // 5 members, 5 weeks → 5 distinct; week 6 starts cycle 2
test('two cycles do not always produce the same order', …          // 6 members, compare 2 groups' orders across 3 cycles; at least one differs
test('running the job twice in the same week creates one round', …
test('two jobs racing create one round', …                          // Promise.all of two sql connections
test('a skipped week gets no round and the rotation does not advance', …
test('a week that already started cannot be skipped → week_already_started', …
test('a member who joins mid-cycle gets a turn in the current cycle', …
test('a member who left is never picked', …
test('the DST week starts at 08:00 local time, once', …             // Europe/Zurich, 2027-03-29: starts_at = 06:00Z; previous week's ends_at equals it
test('a group in another timezone starts at its own 08:00', …       // America/New_York
test('rotation_overview hides the upcoming order', …                // remaining sorted by id; no positions in payload
test('clients cannot read rotation_entries', …
test('the organizer and the group are notified once', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: rotation and weekly rounds`.

---

### Task 4: Proposals, voting outcome, events

**Files:** `supabase/migrations/0008_proposals.sql`, `tests/db/proposals.test.ts`. Extend `loop.ts`: `propose(user, round, overrides?)` (save draft + submit, returns `{proposal, ballot}`), `voteAll(users, ballot, choice)`.

**Interfaces — Produces:**

```
activity_proposals(id uuid pk, group_id, round_id, author_id, attempt int,
   status text in ('draft','voting','rejected','approved','cancelled'),
   title text, description text, starts_at timestamptz, ends_at timestamptz, location text, map_url text,
   event_url text, cost_per_person numeric(10,2), currency text, notes text, cover_path text,
   ballot_id uuid, created_at, submitted_at, decided_at)
   unique (round_id) where status = 'approved';  unique (round_id) where status = 'voting';
   unique (round_id, author_id) where status = 'draft'
events(id uuid pk, group_id, round_id unique, proposal_id unique, organizer_id,
   title, description, starts_at, ends_at, location, map_url, event_url, cost_per_person, currency, notes,
   status text in ('upcoming','completed','cancelled') default 'upcoming', completed_at, cancelled_at)
event_attendees(event_id, user_id, status text in ('expected','excused','attended','missed','not_verified') default 'expected',
   method text null in ('manual','qr'), updated_by uuid, updated_at, pk(event_id, user_id))
```

- `save_proposal_draft(p_round uuid, p_fields jsonb) returns uuid` — caller must be the round's `organizer_id` and the round `awaiting_proposal` (`forbidden` / `round_not_open`). Upserts the caller's single draft. Field limits: title ≤ 80, description ≤ 2000, location ≤ 200, notes ≤ 1000, URLs must start with `https://` or `http://` and be ≤ 500, cost 0..100000, currency `^[A-Z]{3}$` (`invalid_input`). Missing fields are allowed in a draft.
- `submit_proposal(p_proposal uuid) returns uuid` (ballot id) — same caller checks; requires title, `starts_at > app_now()`, and `ends_at` null or `> starts_at` (`invalid_input`). Sets `attempt = round.attempts + 1`, status `voting`, opens a `proposal` ballot closing at `app_now() + voting_hours`, round → `voting`, `attempts + 1`. Notifies the group (`proposal_submitted`).
- `apply_ballot_outcome` branch `proposal`:
  - passed → proposal `approved`; round `approved`, `closed_at`; insert `events` copying the proposal; insert `event_attendees` `expected` for every current member (suspended included); notify group `proposal_approved` with link to the event.
  - failed → proposal `rejected`; notify organizer `proposal_rejected` with body `Not this one. Time for another idea.` and the group with the result. Then: if `app_now() ≥ round.ends_at` → round `missed`, `miss_reason = 'all_rejected'`; else round `awaiting_proposal` with `proposal_deadline = app_now() + resubmit_hours`.
- `close_due_ballots() returns int` — internal; every open ballot with `closes_at ≤ app_now()` → `evaluate_ballot(id, true)`.
- RLS: members select proposals except other people's drafts (`status <> 'draft' or author_id = auth.uid()`); members select `events`, `event_attendees`.

- [ ] **Step 1: tests**

```ts
test('only this week\'s organizer can save or submit a proposal → forbidden', …
test('a draft with only a title saves; submitting it without a date fails → invalid_input', …
test('a start in the past or an end before the start is refused → invalid_input', …
test('a javascript: link is refused → invalid_input', …
test('other members cannot read the organizer\'s draft', …
test('submitting opens a 48-hour ballot and notifies the group', …
test('six of ten Yes approves: an event exists with all ten members expected', …
test('a Yes vote is not attendance: voters and non-voters are all "expected"', …
test('a suspended member is expected at the event but had no vote', …
test('the proposal is rejected at the deadline with too few Yes; the organizer gets "Not this one. Time for another idea."', …
test('after a rejection the same organizer has 24 hours and can submit attempt 2', …
test('a second proposal cannot be submitted while one is in voting → round_not_open', …
test('only one proposal per round can ever be approved', …        // unique index holds under a forced second approval via sql
test('the event date may lie weeks after the round\'s week', …
test('a ballot that resolves as rejected after the week ended makes the week missed (all_rejected), no suspension', …
test('rejected proposals stay readable, with their votes', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: proposals, majority outcome, events`.

---

### Task 5: Deadlines, suspension, abandoned weeks, claiming

**Files:** `supabase/migrations/0009_accountability.sql`, `tests/db/accountability.test.ts`.

**Interfaces — Produces:**

- `deadline_is_paused(p_round uuid) returns boolean` — internal; true while the round has an open `volunteer` ballot or a `pending` swap request (tables arrive in Task 6; this task creates the function returning false and Task 6 replaces it).
- `enforce_proposal_deadlines() returns int` — internal. For rounds `awaiting_proposal` with `proposal_deadline ≤ app_now()` and not paused:
  - `claimed = false` → insert `member_suspensions` (`reason = 'missed_proposal'`, `ends_at = app_now() + suspension_days`), `drop_voter` for that user, notify them (`suspended`), audit `organizer.missed_deadline`.
  - both cases → round `abandoned`, `organizer_id = null`, `claimed = false`; delete the organizer's draft; notify group `week_open` ("This week is open. Anyone can take it.").
- `claim_round(p_round uuid) returns void` — any member (suspended allowed); round must be `abandoned` and `app_now() < ends_at` (`round_not_open`). Sets `organizer_id`, `claimed = true`, status `awaiting_proposal`, `proposal_deadline = least(app_now() + interval '24 hours', greatest(ends_at, app_now() + interval '1 hour'))`. If the claimer has a `pending` entry in the open cycle it becomes `done`. Notify group `rotation_changed`. First caller wins (group lock); the second gets `round_not_open`.
- `close_ended_weeks() returns int` — internal. Rounds with `ends_at ≤ app_now()`: `abandoned` → `missed`/`unclaimed`; `awaiting_proposal` with `attempts > 0` → `missed`/`all_rejected` (no penalty). Notify group `week_missed`. Rounds in `voting` are left for their ballot.
- `group_member_stats(p_group uuid) returns table(user_id uuid, organized int, attended int, excused int, missed int, not_verified int, proposals_missed int, suspended_until timestamptz)` — client, members only (`forbidden`). `organized` = completed events they organized; attendance counts from completed events; `proposals_missed` = count of `missed_proposal` suspensions.

- [ ] **Step 1: tests**

```ts
test('missing the proposal deadline suspends the organizer for 7 days and opens the week', …
test('a group set to 14 days suspends for 14', …
test('the missed deadline shows as proposals_missed = 1 in everyone\'s view of the stats', …
test('a suspended member cannot vote on the next proposal and is not counted: 9 members → 8 voters, threshold 5', …
test('the suspension ends by itself: after 7 days they are in the next snapshot', …
test('missing the 24-hour resubmission deadline after a rejection is penalised the same way', …
test('anyone can claim an abandoned week; the second claimer is refused → round_not_open', …
test('a claimer who misses their 24 hours is not suspended and the week reopens', …
test('an unclaimed week becomes missed (unclaimed) when the week ends', …
test('the failed organizer\'s turn stays used: they are not picked again in this cycle', …
test('a claimer who had not organized yet in this cycle uses up their turn', …
test('a suspended member can still claim a week', …
test('the organizer who met every deadline but was rejected twice is not suspended when the week ends', …
test('stats are refused to non-members → forbidden', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: proposal deadlines, suspension, claiming, stats`.

---

### Task 6: Volunteers and turn swaps

**Files:** `supabase/migrations/0010_volunteers.sql`, `tests/db/volunteers.test.ts`.

**Interfaces — Produces:**

```
volunteer_requests(id uuid pk, round_id, group_id, user_id, status text in ('pending','approved','rejected','closed') default 'pending',
                   ballot_id uuid, created_at, decided_at;  unique (round_id, user_id) where status = 'pending')
organizer_swap_requests(id uuid pk, round_id, group_id, from_user uuid, to_user uuid,
                   status text in ('pending','accepted','declined','cancelled') default 'pending', created_at, decided_at;
                   unique (round_id) where status = 'pending')
```

- `request_volunteer(p_round uuid) returns uuid` — any member except the current organizer (`already_organizer`); round must be `awaiting_proposal` or `voting` (`round_not_open`). Opens a `volunteer` ballot (all eligible members, the volunteer included) closing at `least(app_now() + voting_hours, round.ends_at)`. Notify group `volunteer_requested`.
- `apply_ballot_outcome` branch `volunteer`:
  - passed, and the round is still `awaiting_proposal` or `voting` → `replace_organizer(round, volunteer)`; request `approved`; every other pending request of the round → `closed` and its ballot cancelled; notify group `volunteer_result` + `rotation_changed`.
  - passed but the round is already `approved`/`missed` → request `closed`, no change.
  - failed → request `rejected`; notify the volunteer.
- `replace_organizer(p_round uuid, p_new uuid)` — internal, shared with swaps. If a proposal is in `voting`: cancel its ballot, proposal → `cancelled`. Delete the old organizer's draft. Old organizer's cycle entry → `pending` again (only when the old organizer is the round's `original_organizer_id`). New organizer's entry → `done` if it was `pending`. Round: `organizer_id = p_new`, status `awaiting_proposal`, `claimed = false`, `proposal_deadline = greatest(proposal_deadline, app_now() + interval '12 hours')`.
- `deadline_is_paused` replaced with the real check. When a volunteer ballot or swap resolves without replacing, `proposal_deadline = greatest(proposal_deadline, app_now() + interval '12 hours')`.
- `request_swap(p_round uuid, p_to uuid) returns uuid` — caller is the organizer, round `awaiting_proposal`, target a member and not the caller (`invalid_input`). Notify the target `swap_requested`.
- `respond_swap(p_request uuid, p_accept boolean) returns void` — only `to_user` (`forbidden`); accept → `replace_organizer`, notify group `rotation_changed`, audit `rotation.swapped`. `cancel_swap(p_request)` for `from_user`.
- `admin_set_organizer(p_round uuid, p_user uuid) returns void` — owner/admin, round `awaiting_proposal` or `abandoned`; `replace_organizer`; audit `rotation.admin_override`; notify group `rotation_changed`.
- RLS: members select both tables.

- [ ] **Step 1: tests**

```ts
test('six of ten approve a volunteer: they become this week\'s organizer', …
test('five of ten is not enough: the original organizer stays', …
test('the replaced organizer keeps their turn: they are picked later in the same cycle', …
test('a volunteer who had not organized yet uses up their turn', …
test('a volunteer who already organized this cycle can volunteer again and the cycle is unchanged', …
test('with two volunteers, the first to reach the threshold wins and the other request is closed', …
test('a volunteer approved while a proposal is in voting cancels that proposal and its ballot', …
test('a volunteer vote that passes after the activity was approved changes nothing', …
test('volunteer votes and proposal votes are separate ballots', …
test('the organizer cannot volunteer for their own week → already_organizer', …
test('the proposal deadline does not fire while a volunteer vote is open, and leaves at least 12 hours after it ends', …
test('a swap needs the other member\'s agreement; declining changes nothing', …
test('an accepted swap makes them organizer and returns the first organizer\'s turn', …
test('only the invited member can answer a swap → forbidden', …
test('an admin override is written to the audit log and notifies the group', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: volunteer takeover and turn swaps`.

---

### Task 7: Events — absence requests, changes, attendance, completion

**Files:** `supabase/migrations/0011_events.sql`, `tests/db/events.test.ts`.

**Interfaces — Produces:**

```
absence_requests(id uuid pk, event_id, group_id, user_id, reason text (1..280),
                 status text in ('pending','approved','rejected','void') default 'pending', ballot_id, created_at, decided_at;
                 unique (event_id, user_id) where status = 'pending')
```

- `request_absence(p_event uuid, p_reason text) returns uuid` — caller is an `expected` attendee (`not_expected` otherwise); event `upcoming` and `app_now() < starts_at` (`event_started`). Opens an `absence` ballot excluding the requester, closing at `least(app_now() + voting_hours, starts_at)`. Notify the other members `absence_requested` (body includes the reason).
- `apply_ballot_outcome` branch `absence`: passed → request `approved`, attendee `excused`; failed → `rejected`, attendee stays `expected`. Notify the requester `absence_result`.
- `update_event_details(p_event uuid, p_fields jsonb) returns void` — organizer or owner/admin; only `location, map_url, event_url, cost_per_person, notes, description`; same limits as proposals; event `upcoming`.
- `request_event_change(p_event uuid, p_starts_at timestamptz, p_ends_at timestamptz) returns uuid` and `request_event_cancel(p_event uuid) returns uuid` — organizer or owner/admin; event `upcoming` and not started; one open change/cancel ballot per event (`ballot_open`). Ballot of all eligible members closing at `least(app_now() + voting_hours, starts_at)`; payload holds the new times. Notify group `event_change_requested`.
- Outcome branches: `event_change` passed → update times; approved absences stay; `rejected` requests may be filed again (they are already not `pending`). `event_cancel` passed → event `cancelled`, `cancelled_at`; delete its `event_attendees`; cancel open absence ballots, their requests → `void`. Notify group `event_change_result` either way.
- `mark_attendance(p_event uuid, p_user uuid, p_status text) returns void` — organizer or owner/admin; `app_now() ≥ starts_at` (`event_not_started`); status in (`attended`,`missed`,`excused`,`not_verified`); sets `method = 'manual'`, `updated_by`; audit `attendance.marked` with old and new value. Allowed on `completed` events too (corrections).
- `complete_event(p_event uuid) returns void` — organizer or owner/admin; started; calls `finalize_event`.
- `finalize_event(p_event uuid)` — internal. Fail open absence ballots (`evaluate_ballot(id, true)`). Remaining `expected` rows → `missed` if at least one attendee of this event is `attended`, else `not_verified`. Event `completed`.
- `finalize_due_events() returns int` — internal; at event start: fail still-open absence ballots; at `coalesce(ends_at, starts_at + interval '4 hours') + interval '24 hours'`: `finalize_event`.
- RLS: members select `absence_requests` (reasons are visible to the group by design).

- [ ] **Step 1: tests**

```ts
test('an absence approved by a majority of the others excuses the member', …   // 10 members → 9 voters, 5 yes
test('the requester does not vote on their own absence → not_a_voter', …
test('a rejected absence leaves the member expected', …
test('an absence still undecided when the event starts counts as rejected', …
test('an absence cannot be requested after the event started → event_started', …
test('the reason is readable by group members and not by outsiders', …
test('the organizer edits the address freely; a member cannot → forbidden', …
test('changing the date needs a majority; until then the date is unchanged', …
test('after an approved date change, approved absences stay and a rejected member can ask again', …
test('a cancelled event leaves no attendance records and counts in nobody\'s stats', …
test('attendance cannot be marked before the event starts → event_not_started', …
test('only the organizer or an admin marks attendance → forbidden', …
test('closing an event where some were marked attended turns the rest into missed', …
test('closing an event where nobody was marked turns everyone into not_verified, never missed', …
test('excused members stay excused when the event closes', …
test('an event closes by itself 24 hours after it ends; without an end time, 28 hours after it starts', …
test('a correction after closing is saved and written to the audit log with old and new value', …
test('stats count attended, excused and missed per member across completed events', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: absence votes, event changes, attendance, completion`.

---

### Task 8: Membership changes, the job runner, reminders, scheduling

**Files:** `supabase/migrations/0012_jobs.sql`, `tests/db/jobs.test.ts`. Switch `runJobsAt` in `loop.ts` to `run_due_jobs()`.

**Interfaces — Produces:**

- Trigger on `group_members` delete → `handle_member_departure(group, user)` (internal): `drop_voter`; cycle entries → `removed`; if they are `organizer_id` of a round in `awaiting_proposal` or `voting` → cancel the proposal ballot, proposal `cancelled`, round `abandoned` (no suspension), notify `week_open`; their pending volunteer/swap/absence requests → closed/cancelled/void with ballots cancelled; delete their `event_attendees` rows on `upcoming` events. Skipped entirely when the group itself is being deleted.
- `send_due_reminders() returns int` — internal, all via `notify` with dedupe keys so repeats are free:
  - `proposal_deadline_soon` to the organizer when `proposal_deadline − 6h ≤ app_now()` (dedupe `round:<id>:deadline:<attempts>`).
  - `vote_reminder` to voters without a vote when `closes_at − 12h ≤ app_now()` (dedupe `ballot:<id>:remind`).
  - `event_reminder` to non-excused attendees at 24 h and 2 h before start (dedupe `event:<id>:24h` / `:2h`).
- `run_due_jobs() returns jsonb` — service role only. Runs, in this order, each in its own `begin … exception when others` block that logs to a new table `job_failures(id, step, message, created_at)` and continues: `close_due_ballots`, `enforce_proposal_deadlines`, `close_ended_weeks`, `finalize_due_events`, `start_due_rounds`, `send_due_reminders`. Returns the per-step counts. Takes `pg_advisory_xact_lock(hashtext('next-up-jobs'))` first so overlapping runs queue.
- `create extension if not exists pg_cron`; `select cron.schedule('next-up-jobs', '*/5 * * * *', 'select public.run_due_jobs()')`.

- [ ] **Step 1: tests**

```ts
test('a voter who leaves drops out of the snapshot and the ballot resolves if Yes now reaches the threshold', … // 9 voters, 4 yes, one non-voter leaves → 8 voters, threshold 5 → still open; another leaves → 7, threshold 4 → passed
test('a removed member\'s vote is discarded', …
test('the organizer leaving during their week opens it for volunteers; nobody is suspended', …
test('a member who leaves is no longer expected at upcoming events and keeps their past records', …
test('a member who joins after approval is not expected at that event', …
test('running the jobs twice at the same moment changes nothing the second time', …   // second result all zeros; row counts equal
test('reminders are sent once: deadline, vote, 24 hours and 2 hours before the event', …
test('excused members get no event reminder', …
test('one failing step is logged and the other steps still run', …   // force a failure with a bad row via sql; expect job_failures row and a new round
test('clients cannot call run_due_jobs', …
test('the job is scheduled every five minutes', …                    // select from cron.job
test('a full unattended month: 4 weeks, each with one organizer, no duplicates, cycle order respected', …
```

- [ ] **Step 2–4:** RED → migration → GREEN.
- [ ] **Step 5:** Commit `feat: membership hooks, job runner, reminders, schedule`.

---

### Task 9: Dashboard, this week, proposing and voting (UI)

**Files:** `src/lib/loop-types.ts`, `src/lib/format.ts` + `tests/unit/format.test.ts`, `src/server/data/loop.ts`, `src/components/loop/{organizer-card,state-card,ballot-bar,vote-buttons,countdown}.tsx`, `src/app/(app)/g/[groupId]/page.tsx`, `…/week/page.tsx`, `…/propose/page.tsx` (+ client form), `src/lib/errors.ts` (add every new code), `tests/unit/errors.test.ts`.

**Interfaces:**
- Consumes: all functions from Tasks 1–8.
- Produces:
  - `getDashboard(groupId)` → `{ round | null, organizer, originalOrganizer, state, proposal | null, ballot: { yes, no, voters, threshold, closesAt, myVote, canVote } | null, nextEvent | null, expectedSummary: { expected, excused, pendingAbsences } | null, nextDeadline: { label, at } | null, volunteerRequests: […], mySuspension: { until } | null, loopStarted: boolean, canStart: boolean }`.
  - `state` is one of: `not_started`, `waiting_for_proposal`, `voting_open`, `proposal_rejected` (awaiting resubmission), `approved`, `open_for_volunteers`, `missed`, `between_weeks`.
  - `formatCountdown(to: Date, from: Date): string` → `"3 days"`, `"5 hours"`, `"12 minutes"`, `"now"`; `formatMoney(amount, currency)`; `formatWhen(date, timezone)` (server-side only, group timezone).
  - Dashboard, top to bottom: organizer card (large avatar, name, "is organizing this week"; "taking over from <name>" when replaced; subtle reveal animation, none under reduced motion) → state card with **one** primary action for the viewer (`Propose an activity` for the organizer, `Vote` when they have an open vote, `Let me organize this week` for others while replaceable, `Take this week` when open) and a countdown to the next deadline → next event card → vote participation and expected/absence summary → suspension banner for a suspended viewer ("You can't vote until <date> because a proposal deadline was missed.") → admin-only `Start the weekly rotation` when not started and ≥ 3 members.
  - Week page: proposal details (clickable external link, `Open in Maps` linking to `https://maps.apple.com/?q=<encoded address>` or the given map URL), Yes/No buttons with the fixed labels `Yes, I'm in favor` / `No, not this one`, live tally bar showing `yes / threshold needed of voters`, who has voted, volunteer requests with their own Yes/No, swap request controls for the organizer, and earlier attempts of this round listed under "Rejected ideas" in muted style.
  - Proposal form: fields from master-prompt §7; date and time as native inputs interpreted in the group timezone; `Save draft` and `Submit for voting`; drafts reload on return; submit confirms with a dialog.
  - External links render with `rel="noopener noreferrer" target="_blank"` and only for `http(s)`.
  - Pages refresh their data after each action (`router.refresh()`); no client-side timers decide state.

- [ ] **Step 1:** Unit tests: `formatCountdown` boundaries (59 s → "now", 60 min → "1 hour", 47 h → "47 hours", 48 h → "2 days"), `formatMoney(35, 'EUR')` → `€35.00`, every new error code has a message. Run → FAIL.
- [ ] **Step 2:** Implement loaders, components, pages.
- [ ] **Step 3:** `npm run lint && npm run typecheck && npm test && npm run build` → pass.
- [ ] **Step 4:** Commit `feat: dashboard, weekly page, proposal form, voting`.

---

### Task 10: Event page, rotation, stats (UI)

**Files:** `src/app/(app)/g/[groupId]/events/[eventId]/page.tsx` (+ client parts), `…/rotation/page.tsx`, `…/group/stats/page.tsx`, link rows on the Group tab and dashboard.

**Interfaces — Produces:**
- Event page: details, `Open in Maps`, `Add to calendar` (Task 11 route), attendee list grouped Expected / Excused / (after start) Attended / Missed / Not verified. For an expected viewer before the start: `I can't make it` → reason field → `Ask the group`. Open absence requests show the reason and Yes/No for eligible voters. Organizer/admin: `Edit details`, `Change date` (new date/time → vote), `Cancel event` (→ vote), and after the start `Mark attendance` (per-member segmented control) and `Close event`. Text under attendance marking: "QR check-in arrives later. For now the organizer marks who came."
- Rotation page: current organizer, "Already had their turn" and "Still to come" (unordered, alphabetical), history list with week, organizer, outcome (Approved, Missed — organizer didn't propose, Missed — no idea passed, Missed — nobody took it, Skipped).
- Stats page: one row per member with Organized, Attended, Excused, Missed, Missed proposals; sorted alphabetically by name (never by score); a member suspended now shows "Voting paused until <date>". Empty state before the first completed event.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `npm run lint && npm run typecheck && npm test && npm run build` → pass.
- [ ] **Step 3:** Commit `feat: event page, rotation, stats`.

---

### Task 11: Calendar, .ics, notification list, loop settings (UI)

**Files:** `src/lib/ics.ts`, `tests/unit/ics.test.ts`, `src/app/api/v1/events/[eventId]/ics/route.ts`, `…/calendar/page.tsx` (+ client month grid), `src/app/(app)/notifications/page.tsx`, header bell in the group layout, `…/group/settings/` (loop section).

**Interfaces — Produces:**
- `eventToIcs(event: { id, title, description, location, startsAt: Date, endsAt: Date | null, url: string }): string` — one `VEVENT` in a `VCALENDAR`, `DTSTART`/`DTEND` in UTC (`YYYYMMDDTHHMMSSZ`), end defaults to start + 2 h, `UID:<id>@nextup`, text escaped (`\\`, `\;`, `\,`, `\n`), lines folded at 75 octets, CRLF line endings.
- `GET /api/v1/events/[eventId]/ics` — reads the event through the caller's session (RLS decides); 404 when not visible; `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="<slug>.ics"`.
- Calendar page: month grid and agenda list (toggle kept in the URL `?view=agenda`), showing approved upcoming events, completed events, cancelled events struck through, organizer weeks (week bar with the organizer's name), proposed-but-not-approved dates marked "pending", and deadlines (proposal deadline, vote closing). Month navigation by links `?m=2027-01`. Days are computed in the group timezone on the server.
- Notifications page: newest first, unread dot, each row links to its `link`; opening the page marks all read. Header bell shows the unread count (hidden at 0), `aria-label="Notifications, 3 unread"`.
- Settings, loop section (owner/admin): `Start the weekly rotation` (confirm), week start day and time, proposal deadline hours, voting hours, resubmission hours, suspension 1 or 2 weeks → `update_loop_settings(p_group, p_fields jsonb)` (add this function in a small migration `0013_loop_settings.sql`; owner/admin; range checks as in Task 1; audit `loop.settings_changed`), and `Skip a week` listing the next 8 week starts with skip/unskip.

- [ ] **Step 1:** `tests/unit/ics.test.ts`:

```ts
test('times are written in UTC', …                 // 2027-01-16T19:00+01:00 → DTSTART:20270116T180000Z
test('a missing end time defaults to two hours', …
test('commas, semicolons and newlines are escaped', …
test('long lines are folded and every line ends with CRLF', …
```
  and a db test `update_loop_settings rejects out-of-range values and non-admins`. Run → FAIL.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Full check passes. Commit `feat: calendar, ics export, notification list, loop settings`.

---

### Task 12: End-to-end scenario, README, status

**Files:** `e2e/loop.spec.ts`, `e2e/helpers.ts` (shared sign-in from the Phase 1 spec, plus service-role helpers to add members and move the clock), `README.md`, `.claude/status.md`.

- [ ] **Step 1:** Write `e2e/loop.spec.ts`, following master-prompt §28 with ten members. Three people act in the browser (owner, the picked organizer or volunteer, one member); the other seven act through the database helpers.

```
1. Owner signs in; nine members are added; owner starts the rotation from Settings.
2. Clock → next Monday 08:05 group time; jobs run; Home shows the organizer card with a name.
3. A member taps "Let me organize this week"; six vote Yes (one in the browser); Home shows them as organizer, "taking over from …".
4. The volunteer proposes go-karting, €35, with date, venue and booking link; six vote Yes; Home shows "Approved" and the event card.
5. Everyone has a notification; the bell shows a count; opening the list clears it.
6. A member taps "I can't make it", gives a reason; five of the other nine vote Yes; they show as Excused.
7. Calendar shows the event on its day; "Add to calendar" downloads a file starting with BEGIN:VCALENDAR.
8. Clock → after the event start; the organizer marks six attended and closes the event; stats show attended/excused/missed counts.
9. Clock → the following Monday 08:05; jobs run; a different organizer is shown, and the replaced original organizer is still in "Still to come".
10. That organizer does nothing; clock → Tuesday 20:05; jobs run; Home shows the week is open, stats show one missed proposal, and they cannot vote.
No browser errors during the run.
```

- [ ] **Step 2:** `npm run test:e2e` (both specs) → pass.
- [ ] **Step 3:** Update `README.md` (what works, how the weekly job runs, how to move the clock locally for a demo, known limits) and `.claude/status.md`.
- [ ] **Step 4:** Full gate: `npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build` → all pass. Commit `test: weekly loop end-to-end; docs`.
