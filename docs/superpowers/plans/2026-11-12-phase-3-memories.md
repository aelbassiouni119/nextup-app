# Next Up — Phase 3: Memories and the Hidden Gallery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members upload photos to a private group gallery, attach them to activities, browse a memory timeline, and move photos into a shared hidden gallery that only opens after a fresh passkey (Face ID) check verified by the server.

**Architecture:** Photo files live in two private storage buckets, `media` and `vault`. Uploads go through the server, which validates, re-encodes (dropping location data) and stores three sizes. Rows in `media_assets` are filtered by Row Level Security: a hidden row is only readable while the reader has a live unlock session. Vault files are never readable by clients; the server hands out 60-second signed URLs after checking the session. Passkeys use SimpleWebAuthn.

**Tech Stack:** As before, plus `@simplewebauthn/server` 14.1.0, `@simplewebauthn/browser` 14.0.0, `heic-convert` 2.1.0, `yet-another-react-lightbox` 3.33.0.

**Spec:** `docs/superpowers/specs/2026-11-11-next-up-design.md` §5 (Media, Vault) and `master-prompt.md` §11, §12, §14, §22.

## Global Constraints

- All earlier Global Constraints apply (only `~/nextup-app`; never `~/next-up`; never kill by port; dev on 3210, browser tests on 3211; exact versions; RLS on every table; definer functions check the caller; commit trailer).
- Both buckets are private. No client ever gets an insert/update/delete policy on storage. The `vault` bucket has no client policies at all.
- A hidden photo's row, thumbnail, caption and count are invisible without a live unlock session: not in gallery queries, timeline covers, event photo counts, or anything else read as the user.
- An unlock session is created only by a server-verified WebAuthn assertion with user verification required. It lasts 5 minutes, slides on use, and never exceeds 30 minutes without a new check.
- Signed URLs: 1 hour for normal photos, 60 seconds for hidden ones.
- No notification is sent when photos are uploaded.
- Accepted uploads: JPEG, PNG, WebP, HEIC/HEIF, detected from the bytes; at most 25 MB each; at most 60 uploads per user per 10 minutes.
- The UI never says "Face ID guaranteed": the device may fall back to its passcode.

## Review Focus

1. A photo moved to hidden while someone else has the normal gallery open: their next load must not show it, and the old file path must stop working. (Task 2)
2. An unlock session for group A must not reveal group B's hidden photos to a member of both. (Task 1)
3. An upload that fails halfway (file stored, row not written, or the reverse): no orphan row pointing at nothing; the user sees which file failed and can retry. (Task 2)
4. A corrupt or mislabelled file (a `.jpg` that is HTML, a truncated HEIC): refused with `unsupported_image`, nothing stored. (Task 2)
5. A passkey assertion replayed, or produced for a different challenge, origin or user: refused, no session. (Task 3)

---

### Task 1: Schema, access rules, vault sessions

**Files:** `supabase/migrations/0014_media.sql`, `tests/db/media.test.ts`.

**Interfaces — Produces:**

```
media_assets(id uuid pk, group_id, event_id uuid null → events on delete set null, uploader_id → profiles on delete set null,
             hidden boolean default false, bucket text in ('media','vault') default 'media',
             path_original text, path_display text, path_thumb text, width int, height int, size_bytes int,
             caption text (<= 280), created_at)
media_reports(id uuid pk, asset_id → media_assets cascade, group_id, reporter_id, reason text (1..280), created_at, resolved_at)
vault_credentials(id uuid pk, user_id → profiles cascade, credential_id text unique, public_key text, counter bigint,
                  transports text[], device_name text, created_at, last_used_at)
vault_enrolments(id uuid pk, user_id, status text in ('pending','approved','used','cancelled'), created_at, available_at, decided_at)
vault_unlock_sessions(user_id, group_id, started_at, expires_at, pk(user_id, group_id))
webauthn_challenges(id uuid pk, user_id, kind text, challenge text, group_id uuid null, expires_at)
```

- `vault_unlocked(p_group uuid) returns boolean` — a session row for `auth.uid()` and the group with `expires_at > app_now()`.
- RLS `media_assets` select: `is_member(group_id) and (not hidden or vault_unlocked(group_id))`. No client writes.
- `vault_credentials`: a user selects their own rows without `public_key`/`counter` (column grants); `vault_unlock_sessions`: own rows; `vault_enrolments`: own rows; `webauthn_challenges`: no client access; `media_reports`: owner/admin of the group and the reporter.
- `update_media(p_asset uuid, p_caption text, p_event uuid) returns void` — uploader or owner/admin; the event must belong to the same group; hidden assets need an unlock (the function reads through the same rule).
- `report_media(p_asset uuid, p_reason text) returns uuid` — any member who can see it; notifies owner and admins (`photo_reported`).
- `lock_vault(p_group uuid) returns void` — deletes the caller's session.
- Buckets `media` (50 MB limit) and `vault`; storage select policy on `media` objects: `is_member((storage.foldername(name))[1]::uuid)`. None on `vault`.
- `group_memories(p_group uuid) returns table(event_id, title, starts_at, location, organizer_id, attended int, photo_count int, cover_path text)` — completed events, newest first; counts and cover use only photos the caller may see.

- [ ] **Step 1:** tests

```ts
test('members see normal photos; outsiders see none')
test('a hidden photo is invisible without an unlock session, to its uploader too')
test('with a live session the hidden photo is visible; after it expires it is not')
test('a session for one group does not reveal another group\'s hidden photos')
test('clients cannot create or extend a session, or write media rows')
test('normal queries never return hidden rows: list, count, by event')
test('group_memories counts and cover ignore hidden photos unless unlocked')
test('group_memories lists only completed events, newest first')
test('storage: a member can sign a media path, an outsider cannot, nobody can sign a vault path')
test('clients cannot upload to or delete from either bucket')
test('update_media: uploader and admin may; others may not; event must be in the same group')
test('report_media notifies owner and admins and nobody else')
test('a user reads their passkeys without key material; never someone else\'s')
```

- [ ] **Step 2–4:** RED → migration → GREEN. Commit `feat: media schema, vault sessions, access rules`.

---

### Task 2: Photo pipeline — upload, move, delete

**Files:** `src/server/media/process.ts`, `src/server/media/store.ts`, `src/app/api/v1/media/route.ts`, `src/app/api/v1/media/[assetId]/route.ts`, `src/app/api/v1/media/[assetId]/visibility/route.ts`, `tests/unit/photo-process.test.ts`, `tests/db/media-store.test.ts`.

**Interfaces — Produces:**
- `processPhoto(bytes: Buffer): Promise<{ original: Buffer; display: Buffer; thumb: Buffer; width: number; height: number }>` — type from magic bytes (HEIC via `ftyp` brands `heic, heix, hevc, mif1, msf1`); HEIC → JPEG with `heic-convert` first; `rotate()`; original = JPEG q90 max 4096 px; display = WebP q82 max 2048 px; thumb = WebP q78 400 px cover; no metadata in any output. Errors `file_too_large` (> 25 MB), `unsupported_image`.
- `storePhoto(input: { groupId, userId, eventId?, caption?, bytes }): Promise<string>` — service role. Uploads three files under `<group>/<asset>/…` in `media`, then inserts the row; if the insert fails the files are removed; if any upload fails, the ones already stored are removed.
- `setHidden(assetId: string, hidden: boolean): Promise<void>` — service role. Flips `hidden` first (the row disappears from normal queries immediately), copies the three files to the other bucket, deletes the sources, then sets `bucket`. Safe to repeat after a partial failure.
- `deletePhoto(assetId: string): Promise<void>` — removes files from the row's bucket (and the other one, in case a move was interrupted), then the row.
- Routes (each re-reads the asset **as the user** first, so RLS decides visibility and membership):
  - `POST /api/v1/media` multipart `file, groupId, eventId?, caption?` → `201 { id }`; 401/403/413/415/429.
  - `DELETE /api/v1/media/[assetId]` — uploader or owner/admin.
  - `POST /api/v1/media/[assetId]/visibility { hidden }` — any member; un-hiding needs a live unlock.

- [ ] **Step 1:** tests

```ts
// unit
test('JPEG, PNG and WebP produce three sizes with the stated limits')
test('a HEIC photo is accepted and comes out as JPEG/WebP')          // fixture generated in the test with sharp → skip if the local sharp cannot write HEIC; then use a small committed fixture
test('GPS and camera data are gone from all three outputs')
test('HTML named .jpg, a GIF, an empty file and a truncated JPEG are refused → unsupported_image')
test('26 MB is refused → file_too_large')
// db
test('storePhoto writes three files and one row')
test('storePhoto with an event of another group is refused and stores nothing')
test('a failed row insert leaves no files behind')
test('setHidden(true): the row is hidden, the files are in vault, the old media paths no longer sign')
test('setHidden(false) moves them back')
test('setHidden is safe to run twice')
test('deletePhoto removes the files and the row, hidden or not')
```

- [ ] **Step 2–4:** RED → implement → GREEN. Commit `feat: photo upload, hide and delete pipeline`.

---

### Task 3: Passkeys and unlocking

**Files:** `src/server/vault/policy.ts`, `src/server/vault/webauthn.ts`, `src/app/api/v1/vault/{status,register/options,register/verify,unlock/options,unlock/verify,lock,enrol,media/[assetId]/url}/route.ts`, `tests/unit/vault-policy.test.ts`, `tests/db/vault-sessions.test.ts`.

**Interfaces — Produces:**
- `relyingParty(): { id: string; origin: string; name: 'Next Up' }` from `NEXT_PUBLIC_APP_URL`.
- `enrolmentDecision(input: { credentialCount: number; lastSignInAt: Date; enrolment: { status: string; availableAt: Date } | null; now: Date }): 'allowed' | 'needs_fresh_sign_in' | 'needs_request' | 'waiting'` — first passkey: allowed when the sign-in is at most 10 minutes old, else `needs_fresh_sign_in`. Further passkeys: `allowed` when an enrolment is `approved`, or `pending` and `availableAt ≤ now` (24 h), and the sign-in is fresh; `needs_request` with no enrolment; `waiting` otherwise.
- `startUnlock(userId, groupId)`, `finishUnlock(userId, response)` → stores/consumes a single-use challenge (2 min), verifies with `requireUserVerification: true`, checks the counter, updates `counter`/`last_used_at`, upserts the session (`expires_at = now + 5 min`, `started_at` kept if still live, capped at `started_at + 30 min`).
- `touchSession(userId, groupId)` — slides a live session; returns the new expiry or null.
- Routes: status (`{ enrolled, unlockedUntil, enrolment }`), register options/verify, unlock options/verify, lock, `enrol` (POST request; POST `{ approve: id }` needs a live unlock on the approving device), and `GET media/[assetId]/url?size=thumb|display|original` → 60 s signed URL after a session check (and slides it).
- A requested enrolment notifies the user (`passkey_requested`: "A new device asked to open hidden galleries").

- [ ] **Step 1:** tests

```ts
// unit: enrolmentDecision
test('first passkey needs a sign-in from the last 10 minutes')
test('a second passkey needs a request; pending for 24 hours it waits; then it is allowed')
test('an approved request allows it at once; a used or cancelled one does not')
// db: sessions
test('touchSession slides a live session by 5 minutes and never past 30 minutes from the start')
test('touchSession does nothing for an expired session')
test('a challenge can be consumed once, only by its user, and not after it expires')
```

- [ ] **Step 2–4:** RED → implement → GREEN. WebAuthn verification itself is exercised in Task 6 with a virtual authenticator. Commit `feat: passkey enrolment and vault unlocking`.

---

### Task 4: Memories — timeline, gallery, uploading, viewer

**Files:** `src/server/data/media.ts`, `src/app/(app)/g/[groupId]/memories/{page.tsx,photos/page.tsx,[eventId]/page.tsx}`, `src/components/media/{uploader,photo-grid,viewer}.tsx`, event page link.

**Produces:**
- Memories tab = timeline of completed activities (editorial cards: cover, title, date, place, organizer, who came, photo count), year filter chips and a search field (`?year=&q=`), with links to **All photos** and **Hidden gallery**. Empty state when nothing is completed.
- Memory page for one activity: details, attendees, its photos, upload.
- All photos: grid of every visible photo, including ones not attached to an activity; upload with optional activity and caption.
- Uploader: multiple files, `accept="image/*,.heic,.heif"`, camera allowed; files over 3.5 MB are downscaled in the browser to 2560 px JPEG when the browser can decode them (keeps uploads under hosting body limits); one row per file with progress, success or the error and a Retry button.
- Viewer: fullscreen, swipe, pinch/double-tap zoom, caption, uploader, date, Download, and a menu: Move to hidden, Edit caption, Attach to activity, Report, Delete (as permitted).

- [ ] Implement; `lint`, `typecheck`, `test`, `build` pass. Commit `feat: memory timeline, gallery, uploads, viewer`.

---

### Task 5: Hidden gallery

**Files:** `src/app/(app)/g/[groupId]/memories/hidden/{page.tsx,vault-gate.tsx,vault-grid.tsx}`, `src/app/(app)/profile/passkeys.tsx`.

**Produces:**
- Locked state: padlock, one prominent **Unlock** button, a line "Uses this device's Face ID, Touch ID or passcode." No counts, thumbnails or titles.
- Not enrolled: explains passkeys in two sentences and **Set up on this device**; when a request is needed, shows "Approve it on a device that already has it, or wait until <time>".
- Unlocked: grid and viewer using 60-second URLs fetched per photo; **Lock** button; locks after 2 minutes without interaction and when the app goes to the background; "Move back to gallery" in the viewer.
- A note: "Copies already downloaded or shared elsewhere can't be protected."
- Profile: list of this account's passkeys (device name, added, last used), remove one, approve a pending request.

- [ ] Implement; checks pass. Commit `feat: passkey-protected hidden gallery`.

---

### Task 6: Browser tests, README, status

- [ ] `e2e/memories.spec.ts` (WebKit, iPhone size): finish an activity through the database helpers; upload two photos on its memory page; they appear in the timeline card count, the memory page and All photos; open the viewer; an outsider's request for the signed file path fails; open Hidden → locked screen shows no counts.
- [ ] `e2e/vault.spec.ts` (new Chromium project with a CDP virtual authenticator, user verification on): set up a passkey, unlock, move a photo to hidden from the viewer, see it gone from All photos and present in Hidden, lock, confirm the list endpoint and the old file path both refuse, unlock again, move it back. With user verification turned off on the authenticator, unlocking fails.
- [ ] README and `.claude/status.md`; full gate; commit `test: memories and vault end-to-end; docs`.
