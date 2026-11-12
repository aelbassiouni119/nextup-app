# Next Up — Phase 5: Ideas, Recap, Apple Album Link, Account Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the product: a shared bank of activity ideas the organizer can turn into a proposal, a yearly recap built from real data, a link to the group's Apple Shared Album with manual sharing, account export and deletion, loading and error states everywhere, and a written roadmap for a native iOS companion.

**Architecture:** Same as before: SQL functions for changes, RLS for reads, thin screens. The recap is computed on request from stored data by one SQL function; nothing is precomputed or invented.

**Tech Stack:** No new libraries. The recap share image is drawn on a `<canvas>` in the browser.

**Spec:** `master-prompt.md` §13, §15, §18, §19, §22 (account controls), §10 (native research), §27 item 10; design doc §4 (recap awards are positive only), §8.

## Global Constraints

- All earlier Global Constraints apply.
- The recap never shows a hidden photo, even to someone who has the hidden gallery unlocked, and its numbers come only from stored rows. A year with nothing finished has no recap.
- Awards are positive and can be shared by several people; nothing ranks who missed most.
- The Apple Shared Album is a link the group stores. The app never reads iCloud, and says so. Nothing hidden is ever offered to the share sheet from the normal gallery (it is not there).
- Saving an idea notifies nobody and starts no vote.
- Deleting an account is refused while the person owns a group that has other members.

## Review Focus

1. A recap for a year where every photo of the group is hidden: totals count no hidden photos and the highlights slide is skipped rather than empty. (Task 2)
2. An idea turned into a proposal after the idea was edited or deleted by someone else in the meantime: the draft still gets the text the organizer saw, or a clear error; never a half-filled draft. (Task 1)
3. A stored album link that is not an https link (`javascript:`, `http://`, a bare word): refused when saved and never rendered as a link. (Task 3)
4. Account deletion for someone who is this week's organizer or has an open request: their week opens for volunteers and their requests close, exactly as when leaving a group. (Task 4)
5. Export for a member of two groups: contains their own data from both and nothing written by anyone else (no other people's reasons, votes, emails or photos). (Task 4)

---

### Task 1: Ideas bank

**Files:** `supabase/migrations/0018_ideas.sql`, `tests/db/ideas.test.ts`, `src/app/(app)/g/[groupId]/ideas/{page.tsx,idea-form.tsx,idea-actions.tsx}`, propose page hook-up.

**Interfaces — Produces:**

```
activity_ideas(id uuid pk, group_id, author_id → profiles set null, title text (1..80), description text (<= 1000),
               link text, location text (<= 200), cost_per_person numeric(10,2), currency text, created_at, updated_at)
idea_favorites(idea_id → activity_ideas cascade, user_id → profiles cascade, created_at, pk(idea_id, user_id))
activity_proposals += category text null; events += category text null
    -- one of: food, sports, outdoors, games, culture, trip, party, other
```

- `save_idea(p_group uuid, p_idea uuid, p_fields jsonb) returns uuid` — `p_idea` null creates (any member); otherwise author or owner/admin edits. Same field rules as proposals (`is_http_url`, limits) → `invalid_input`. Rate limit 30 new ideas per user per day.
- `delete_idea(p_idea uuid)` — author or owner/admin.
- `toggle_idea_favorite(p_idea uuid) returns boolean` — members; returns the new state.
- `use_idea(p_idea uuid, p_round uuid) returns uuid` — the round's organizer, round `awaiting_proposal`; writes the idea's fields into their draft (keeping any date already chosen) and returns the draft id. The idea stays in the bank.
- `save_proposal_draft` / event creation carry `category` (validated against the list); proposal form gets a Category select; `ActivityDetails` shows it.
- RLS: members select both tables (favorites: everyone's, so counts can be shown).
- Ideas tab: list sorted by favorites then newest, a heart toggle with count, "Mine" and "Favorites" filters (`?show=`), add/edit form (bottom sheet), delete with confirm; when the viewer is this week's organizer and the week awaits a proposal, each idea has **Use for this week** → opens the propose page with the draft filled.

- [ ] **Step 1:** tests

```ts
test('any member saves an idea; others in the group see it; outsiders do not')
test('only the author or an admin edits or deletes it')
test('bad links, overlong text and negative costs are refused')
test('favoriting twice toggles; favorites of other groups\' ideas are refused')
test('saving an idea creates no notification and no ballot')
test('use_idea fills the organizer\'s draft and keeps the idea; a date already in the draft is kept')
test('use_idea is refused for anyone but this week\'s organizer, and when the week is not awaiting a proposal')
test('use_idea on a deleted idea fails cleanly and leaves the draft as it was')
test('a category outside the list is refused; an approved proposal passes its category to the event')
```

- [ ] **Step 2–5:** RED → migration → GREEN → screens → checks. Commit `feat: ideas bank and activity categories`.

---

### Task 2: Yearly recap

**Files:** `supabase/migrations/0019_recap.sql`, `tests/db/recap.test.ts`, `src/app/(app)/g/[groupId]/recap/[year]/{page.tsx,recap-deck.tsx}`, entry points on Memories and Home, job step.

**Interfaces — Produces:**
- `group_recap(p_group uuid, p_year int) returns jsonb` — members only; years are calendar years in the group's timezone. `null` when no activity was completed that year. Otherwise:

```
{ year, activities, busiest_month: { month: 1..12, count }, organizers, photos,          -- photos: non-hidden only
  attendance: { attended, excused, missed, rate },                                        -- rate = attended / (attended + missed), null if 0
  categories: [{ category, count }] (most common first, only where set),
  memorable: [{ event_id, title, starts_at, attended, photos }] (top 3 by photos then attended),
  highlights: [{ asset_id, path_display }] (up to 6 non-hidden photos, spread over the year),
  awards: [{ key: 'planner' | 'always_there' | 'photographer' | 'idea_machine', user_ids: [...], value }] }
```
  Awards: `planner` most completed activities organized; `always_there` attended every activity they were expected at (at least 2); `photographer` most non-hidden photos uploaded; `idea_machine` most ideas saved. Ties share the award. An award with no qualifying person is left out.
- `announce_recaps(p_group uuid default null) returns int` — job step (added to `run_due_jobs`): from 1 January 09:00 group time, for a group with a recap for the year just ended, notifies members once (`recap_available`, dedupe `recap:<group>:<year>`).
- Recap screen: a deck of full-screen slides (one stat per slide, large type on the accent colour, the last slide lists awards with avatars), tap right/left or swipe, progress bars on top, keyboard arrows, reduced-motion safe. **Share** on the last slide draws a 1080×1350 summary card on a canvas (group name, year, the four headline numbers, awards by first name, no photos) and hands it to the share sheet as a PNG where `navigator.canShare({ files })` is true, else downloads it.
- Entry points: Memories shows "Your 2026 recap" from January to March for the previous year, and a "Recaps" row listing every year that has one.

- [ ] **Step 1:** tests

```ts
test('a year with no completed activity has no recap')
test('counts: activities, organizers, busiest month, attendance and rate match the stored rows')
test('photos and highlights never include hidden photos, unlocked or not')
test('a year whose photos are all hidden has photos 0 and no highlights')
test('year boundaries follow the group timezone')          // event at 2026-12-31 23:30 Zurich counts for 2026
test('awards: ties share; always_there needs at least two expected activities; none is negative')
test('categories count only activities that have one')
test('outsiders get nothing')
test('the recap is announced once, in January, only to groups that have one')
```

- [ ] **Step 2–5:** RED → migration → GREEN → screens → checks. Commit `feat: yearly recap`.

---

### Task 3: Apple Shared Album link and sharing out

**Files:** `supabase/migrations/0020_album.sql`, `tests/db/album.test.ts`, gallery header + settings field, `src/components/media/share-button.tsx`.

**Produces:**
- `groups.shared_album_url text`; `set_shared_album(p_group uuid, p_url text) returns void` — owner/admin; null or empty clears; must match `^https://[^\s]+$`, ≤ 500 chars, host `icloud.com`, `www.icloud.com` or `share.icloud.com` (`invalid_input` otherwise); audit `album.link_changed`.
- All photos page: when set, **Open Apple Shared Album** (external link, `rel="noopener noreferrer"`). Settings: the field, with the note "Next Up can open your album, but cannot read or sync it: Apple offers no way to do that. Photos you move to hidden here stay in the Apple album if they were already added there."
- Viewer: **Share** for normal photos: fetches the full-size copy and calls `navigator.share({ files })` where supported (from there the person can choose "Add to Shared Album"); hidden photos have no Share button.

- [ ] tests: link validation table (accepts the three hosts over https; refuses `http://`, `javascript:`, other hosts, 501 chars), only admins set it, members read it, cleared by empty string. Implement; checks. Commit `feat: Apple Shared Album link and photo sharing`.

---

### Task 4: Account export and deletion

**Files:** `src/server/account/{export.ts,delete.ts}`, `src/app/api/v1/account/{export,delete}/route.ts`, profile section, `tests/db/account.test.ts`, `docs/account-deletion-policy.md`.

**Produces:**
- `exportAccount(userId): Promise<object>` — profile; memberships (group name, role, joined); proposals authored; own votes (ballot kind, choice, date); own absence requests with reasons; own attendance; own ideas and favorites; metadata of photos uploaded (no files, hidden ones only as a count); own notifications; own passkeys (device name, dates). Nothing authored by anyone else.
- `GET /api/v1/account/export` → `application/json` attachment `next-up-export.json`.
- `deleteAccount(userId): Promise<void>` — refuses with `owner_required` while the person owns a group with other members; leaves every group through the same path as "Leave group" (so weeks reopen and requests close); groups where they were the only member are deleted; photos they uploaded stay in their groups without a name; passkeys, sessions, subscriptions and notifications go; finally the auth user is deleted.
- `POST /api/v1/account/delete { confirmEmail }` — email must match; signs the browser out.
- Profile: **Download my data**, and **Delete account** (dialog explaining the policy; type your email to confirm).
- `docs/account-deletion-policy.md`: what is deleted, what stays and why, in plain language.

- [ ] tests: export contains own rows from two groups and none of other people's; owner with members is refused; member deletion reopens their week and voids requests; sole-member group is removed; uploaded photos remain with no uploader; the user can no longer sign in (`auth_user_state` → none). Implement; checks. Commit `feat: account export and deletion`.

---

### Task 5: Loading and error states, dark mode check, native iOS roadmap, final docs

**Files:** `src/app/(app)/g/[groupId]/loading.tsx`, `src/app/(app)/error.tsx`, `src/app/global-error.tsx`, `docs/native-ios-roadmap.md`, `README.md`, `.claude/status.md`, `e2e/extras.spec.ts`.

**Produces:**
- Skeleton loading state for group screens; an error screen with **Try again** and **Go home**; both respect the theme.
- `docs/native-ios-roadmap.md`: what a native companion would add and what is and is not possible: Core NFC (reads tags, cannot do phone-to-phone taps; needs an entitlement), Multipeer Connectivity, Bluetooth LE proximity, Nearby Interaction (UWB, needs both phones to run the app and exchange discovery tokens), and a challenge-response handshake that plugs into the existing `redeem_checkin` API; which backend pieces are reused unchanged; a staged plan. Clearly marked as research, not implemented.
- `e2e/extras.spec.ts`: save an idea, favorite it, use it as this week's proposal; open the recap for a seeded year and step through the slides; set and open the album link; download the data export; screenshots of Home, Week, Memories and Recap in dark mode for a visual check.
- README brought up to date for all five phases, including the full list of limitations and the deployment steps.

- [ ] Implement; full gate; commit `feat: loading and error states; docs; extras end-to-end`.
