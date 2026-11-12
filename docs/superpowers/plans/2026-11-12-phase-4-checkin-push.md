# Next Up — Phase 4: Check-in and Push Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On event day the organizer starts a check-in and members prove they are there by scanning a rotating code (or typing its short number); and every in-app notification can also arrive as a push notification on phones that allow it, respecting each person's settings and quiet hours.

**Architecture:** Check-in is a server-issued, single-use, short-lived challenge per session, redeemed by the signed-in member themself; it writes the same attendance records as manual marking. Push is an outbox: notifications are already rows; a delivery endpoint claims undelivered rows and sends them with Web Push (VAPID), triggered every minute by `pg_cron` + `pg_net`. A small service worker shows the notification and opens the right screen.

**Tech Stack:** As before, plus `qrcode` (QR as SVG), `jsqr` (decode camera frames), `web-push` (VAPID delivery). Versions pinned at install time.

**Spec:** design doc §3.5, §5 (Check-in, Scheduling); `master-prompt.md` §10, §17, §9 (attendance history), §23.

## Global Constraints

- All earlier Global Constraints apply (only `~/nextup-app`; never `~/next-up`; never kill by port; dev 3210, tests 3211; exact versions; RLS everywhere; definer functions check the caller; commit trailer).
- The app never claims NFC or proof of proximity. The check-in screen says: "Scanning discourages checking in from elsewhere, but can't prove you're in the room."
- A check-in code works once, for 20 seconds, only for a signed-in member who is on the event's list, and only for themself.
- Manual marking by the organizer stays available as the backup and is recorded as `manual`; code check-ins as `qr`.
- No notification exists for photo uploads. Push text is exactly the in-app title and body, which never contain hidden-gallery content.
- Push permission is requested only from a button press.
- In-app notifications are always written; preferences and quiet hours affect push only.
- A notification is pushed at most once per device.

## Review Focus

1. Two members type or scan the same code in the same second: one is checked in, the other gets "that code was just used, look at the screen again", and the organizer's screen has already moved on. (Task 1)
2. A member who is not on the event's list (joined after approval, or excused) scans the code: refused with a clear reason; an excused member is told they are excused, not marked attended. (Task 1)
3. A push subscription that the push service reports as gone (404/410): removed, and never retried; other devices of the same person still get the push. (Task 3)
4. Quiet hours that cross midnight (22:00–07:00) in the person's timezone: nothing is pushed inside them, and what was held back is pushed once after they end, unless it is by then more than 12 hours old. (Task 3)
5. Check-in started for an event that is then closed or cancelled: codes stop working at once. (Task 1)

---

### Task 1: Check-in sessions and challenges (database)

**Files:** `supabase/migrations/0016_checkin.sql`, `tests/db/checkin.test.ts`.

**Interfaces — Produces:**

```
checkin_sessions(id uuid pk, event_id → events cascade, group_id, started_by, started_at, expires_at, ended_at;
                 unique (event_id) where ended_at is null)
checkin_challenges(id uuid pk, session_id → checkin_sessions cascade, token_hash text unique, short_code text,
                   issued_at, expires_at, used_by uuid null, used_at)
```

- `start_checkin(p_event uuid) returns uuid` — organizer or owner/admin; event `upcoming`; allowed from 60 minutes before the start (`event_not_started` earlier). Returns the live session if one exists. Session lasts until `greatest(starts_at, now) + 4 hours`. Notifies expected attendees (`checkin_open`: "Check-in is open for <title>").
- `end_checkin(p_session uuid) returns void` — same people.
- `issue_checkin_challenge(p_session uuid) returns table(token text, short_code text, expires_at timestamptz)` — same people; session live (`checkin_closed` otherwise). Returns the current unused challenge if it has more than 5 seconds left, else creates one (32 random bytes base64url; 6-digit `short_code` unique among the session's live challenges; `expires_at = now + 20 s`). Only the hash of the token is stored.
- `redeem_checkin(p_code text) returns jsonb` — any signed-in user; `p_code` is a token or `"<event uuid>:<6 digits>"`. Checks in order: rate limit 10 per minute per user (`rate_limited`); challenge exists (`checkin_invalid`); session live and event `upcoming` (`checkin_closed`); not expired (`checkin_expired`); caller is on the event's list (`not_expected`); caller's status `excused` → returns `{ result: 'excused' }` and consumes nothing; already `attended` → `{ result: 'already' }`, consumes nothing; challenge unused (`checkin_used`). Then marks the challenge used and the attendee `attended`, `method = 'qr'`; returns `{ result: 'checked_in', event_id, title }`.
- `finalize_event` (replace): "attendance was taken" is now true when a check-in session existed for the event **or** anyone is marked attended.
- `expire_checkin_sessions(p_group uuid default null) returns int` — job step: ends sessions past `expires_at` or whose event is no longer `upcoming`; added to `run_due_jobs`' step list.
- RLS: members of the group select `checkin_sessions`; `checkin_challenges` has no client access.
- `my_attendance(p_group uuid) returns table(event_id, title, starts_at, status, method)` — the caller's own record across completed events, newest first.

- [ ] **Step 1:** tests

```ts
test('only the organizer or an admin starts check-in, and not earlier than an hour before')
test('starting twice returns the same session')
test('a member checks in with the token: attended, method qr, challenge used')
test('a member checks in with the event id and the 6-digit code')
test('a used code cannot be used again → checkin_used; the next issued challenge is a new one')
test('two members redeeming the same code at once: exactly one succeeds')
test('an expired code is refused → checkin_expired')
test('the organizer screen gets the same challenge while it is fresh, a new one after it is used or stale')
test('someone not on the list is refused → not_expected; an outsider too')
test('an excused member is told so and stays excused')
test('checking in twice is harmless: already, nothing consumed')
test('nobody can check in someone else: redeem always applies to the caller')
test('codes stop working when check-in ends, the event closes, or it is cancelled → checkin_closed')
test('members cannot issue challenges or read them')
test('closing an event after a check-in with nobody scanned marks the unmarked as missed, not not_verified')
test('the job ends sessions that ran out')
test('my_attendance shows the caller only their own history')
test('the eleventh attempt in a minute is rate limited')
```

- [ ] **Step 2–4:** RED → migration → GREEN. Commit `feat: check-in sessions and one-time codes`.

---

### Task 2: Check-in screens

**Files:** `src/app/(app)/g/[groupId]/events/[eventId]/checkin/page.tsx` (organizer screen) + client `checkin-board.tsx`, `src/components/checkin/{scan-button,code-form}.tsx`, `src/app/(app)/checkin/[token]/page.tsx`, `src/app/api/v1/checkin/challenge/route.ts`, event page changes, `src/app/(app)/g/[groupId]/group/attendance/page.tsx`.

**Produces:**
- Event page (organizer/admin, from an hour before): **Start check-in** → organizer screen.
- Organizer screen: large QR (SVG from `qrcode`, encoding `<APP_URL>/checkin/<token>`), the 6-digit code in large type beneath, refreshed by polling `POST /api/v1/checkin/challenge { sessionId }` every 3 seconds (the endpoint calls `issue_checkin_challenge` as the user and renders the QR server-side); a live list "Checked in · n of m" with names; **End check-in**; manual marking link; the honesty line from Global Constraints.
- Member, on the event page while a session is live: **Scan code** (camera via `getUserMedia`, frames decoded with `jsqr`; falls back to the code form when the camera is refused or unavailable) and a 6-digit form. Success shows a full-width confirmation with a check mark (no motion under reduced-motion) and their name appears on the organizer's screen within 3 seconds.
- `/checkin/[token]` (for people who scan with the phone's Camera app): redeems on a button press ("Check in to <title>"), not on load; signed-out visitors are sent to sign in and come back.
- Attendance page: the signed-in member's own history from `my_attendance`, linked from the Group tab.
- Error codes get messages: `checkin_invalid`, `checkin_closed`, `checkin_expired`, `checkin_used`.

- [ ] Implement; `lint`, `typecheck`, `test`, `build` pass. Commit `feat: check-in screens`.

---

### Task 3: Push outbox, preferences, delivery

**Files:** `supabase/migrations/0017_push.sql`, `src/server/push/{quiet-hours.ts,deliver.ts}`, `src/app/api/v1/push/{subscribe,test}/route.ts`, `src/app/api/v1/jobs/push/route.ts`, `scripts/push-setup.ts`, `tests/unit/quiet-hours.test.ts`, `tests/db/push.test.ts`.

**Interfaces — Produces:**

```
push_subscriptions(id uuid pk, user_id → profiles cascade, endpoint text unique, p256dh text, auth text,
                   device_label text, created_at, last_success_at)
notification_preferences(user_id pk → profiles cascade, push_enabled boolean default true,
                   quiet_start time null, quiet_end time null, timezone text default 'Europe/Zurich',
                   muted_kinds text[] default '{}')
notifications += pushed_at timestamptz, push_claimed_at timestamptz, push_attempts int default 0
job_config(key text pk, value text)   -- service role only: push_webhook_url, push_webhook_secret
```

- `save_push_subscription(p_endpoint, p_p256dh, p_auth, p_label) returns void`, `delete_push_subscription(p_endpoint) returns void`, `save_notification_preferences(p_fields jsonb) returns void` — the caller's own; validation: endpoint `https://` ≤ 1000 chars; times `HH:MM`; timezone in `pg_timezone_names`; `muted_kinds` ⊆ the known mutable kinds.
- `claim_push_batch(p_limit int default 100) returns table(notification_id, user_id, title, body, link, kind, dedupe_key, created_at)` — service role. Claims rows with `pushed_at is null`, `push_attempts < 3`, not claimed in the last 5 minutes, created within the last 12 hours; sets `push_claimed_at`, increments attempts; uses `for update skip locked`.
- `inQuietHours(now: Date, prefs: { quietStart: string | null; quietEnd: string | null; timezone: string }): boolean` — handles ranges across midnight; equal start and end means none.
- `deliverPending(send = webpush.sendNotification): Promise<{ sent: number; skipped: number; failed: number; removed: number }>` — for each claimed row: no subscription, push disabled, or kind muted → mark `pushed_at` (nothing to send, ever); in quiet hours → release the claim without counting the attempt; else send to every subscription of the user with payload `{ title, body, link, tag: dedupe_key }`, TTL 12 h; 404/410 → delete that subscription; any success → `pushed_at`; all failed with other errors → leave for retry.
- `POST /api/v1/jobs/push` — header `x-job-secret` must equal `PUSH_WEBHOOK_SECRET` (constant-time compare); runs `deliverPending`; 404 when VAPID keys are not configured.
- `POST /api/v1/push/subscribe` / `DELETE` — saves or removes this device's subscription for the signed-in user; `POST /api/v1/push/test` sends "Notifications are working" to the caller's devices.
- Schedule: `cron.schedule('next-up-push', '* * * * *', …)` calling a function that, when `job_config` has a URL, does `net.http_post` to it with the secret; does nothing otherwise.
- `scripts/push-setup.ts` (`npm run push:setup`): generates VAPID keys and a webhook secret into `.env.local` (keeping existing ones) and writes `job_config` for local use (`http://host.docker.internal:3210/api/v1/jobs/push`).
- Env: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_WEBHOOK_SECRET`.

- [ ] **Step 1:** tests

```ts
// unit
test('22:00–07:00 covers 23:30 and 06:59 and not 07:00 or 21:59, in the person\'s timezone')
test('09:00–17:00 covers noon only; equal or missing times mean no quiet hours')
// db + deliverPending with a recording sender
test('a notification is pushed once to each of the person\'s devices, with its title, body and link')
test('running delivery twice sends nothing the second time')
test('no subscription, push switched off, or a muted kind: marked done, nothing sent, in-app row untouched')
test('inside quiet hours nothing is sent; after they end it is sent once; older than 12 hours it is dropped')
test('a subscription reported gone is deleted; the person\'s other device still gets it')
test('a temporary failure is retried, at most three times')
test('two deliveries at once do not send the same notification twice')
test('people only manage their own subscriptions and preferences; invalid values are refused')
test('there is no notification kind for photo uploads')   // store a photo → notifications table unchanged
test('the delivery endpoint refuses a missing or wrong secret')
```

- [ ] **Step 2–4:** RED → implement → GREEN. Commit `feat: push outbox, preferences and delivery`.

---

### Task 4: Service worker, enabling push, settings, install guide

**Files:** `public/sw.js`, `src/components/push/{push-settings,install-guide}.tsx`, `src/app/(app)/profile/notifications/page.tsx`, manifest tweaks, profile link.

**Produces:**
- `sw.js`: `push` → `showNotification(title, { body, tag, data: { link }, icon, badge })`; `notificationclick` → focus an open window and navigate it to the link, or open one; no caching of pages (auth'd, per-user content).
- Notification settings page: **Turn on notifications on this device** (registers the worker, asks permission from the tap, subscribes, saves); state shown as On / Off / Blocked in system settings; **Send a test**; quiet hours (two time fields + timezone); switches per group of kinds (Votes and proposals, Reminders, Rotation and week changes, Absences and event changes); a note that the in-app list always keeps everything.
- Install guide, shown on iPhone/iPad Safari when not installed: 1 Open in Safari, 2 Share → Add to Home Screen, 3 Open Next Up from the Home Screen, 4 Turn on notifications. Hidden once installed. On other browsers that lack push support: one line saying so.

- [ ] Implement; checks pass. Commit `feat: push notifications on device, settings, install guide`.

---

### Task 5: Browser tests, README, status

- [ ] `e2e/checkin.spec.ts` (WebKit): organizer starts check-in and sees a QR and a 6-digit code; a member types the code on the event page and sees the confirmation; the organizer's list shows them; the same code typed by a second member is refused with the "just used" message; after **End check-in** a fresh code is refused; closing the event marks the unscanned as missed.
- [ ] `e2e/push.spec.ts` (Chromium project): the settings page registers the service worker; with notification permission granted the device subscribes and the subscription is stored; a "new proposal" notification is delivered through `deliverPending` to a local fake push endpoint started by the test and arrives with the right title and link. (Real push services are not reachable from a headless browser; this is stated in the README.)
- [ ] README and `.claude/status.md`; full gate; commit `test: check-in and push end-to-end; docs`.
