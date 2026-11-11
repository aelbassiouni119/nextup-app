# Next Up — Phase 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An invite-only, multi-group PWA shell where a bootstrap owner signs in by email code, creates a group, invites friends, and members manage profiles and roles, all against local Supabase with group isolation enforced in the database.

**Architecture:** Next.js App Router front end. All state changes are `security definer` Postgres functions called through the Supabase client; reads go through Row Level Security. Next route handlers under `/api/v1` exist only where a server secret or Node is needed (sending sign-in codes, avatar processing).

**Tech Stack:** Next.js (current stable, App Router), React, TypeScript strict, Tailwind CSS, shadcn/ui, Lucide, Supabase (CLI 2.122 local stack: Postgres, Auth, Storage, Mailpit), `@supabase/ssr`, Zod, sharp, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-11-next-up-design.md` (wins on conflict) and `docs/superpowers/specs/master-prompt.md` sections 2, 3, 4, 19, 22, 25.

Later phases (2 core loop, 3 memories, 4 check-in and push, 5 extras) get their own plans, written when each begins.

## Global Constraints

- Work only inside `~/nextup-app`. Never read, list or modify `~/next-up`.
- No hosted Supabase. Everything runs on `supabase start` (Docker). Never commit `.env.local`.
- Pin exact dependency versions in `package.json` (no `latest`, no `^`).
- The service-role key is used only in server code under `src/server/` and in tests. Never import `src/server/*` from a client component.
- Every table has RLS enabled. No table gets a client-facing INSERT/UPDATE/DELETE policy when a function exists for that change.
- Every Postgres function that changes state is `security definer`, sets `search_path = public, extensions`, and checks `auth.uid()` membership/role itself.
- Function errors use `raise exception using errcode = 'P0001', message = '<code>'` with the snake_case codes named in this plan; the UI maps codes to copy.
- Emails are stored and compared as `citext`.
- Default group timezone `Europe/Zurich`, default currency `CHF`.
- Roles: `owner`, `admin`, `member`. Exactly one owner per group.
- Mobile first: 44px minimum touch targets, safe-area insets, light and dark themes, `prefers-reduced-motion` respected.
- No placeholder screens or buttons without behaviour. Tabs whose feature arrives in a later phase show a real empty state that says what will appear there.
- Commit after every task with a `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` trailer.

## Review Focus

1. A sign-in link opened in Safari while the user wants the session in the installed PWA: the email must also carry a 6-digit code that can be typed into the PWA. (Task 3)
2. Invitation tied to `Amin@Example.com`, user signs in as `amin@example.com `: must match after trim and case-fold. (Task 4)
3. An existing member opens a valid invitation for their own group: no duplicate membership, no use consumed, lands in the group. (Task 4)
4. The only owner tries to leave, or an admin tries to remove or demote the owner: refused with `owner_required`. (Task 5)
5. A group saved with a timezone string Postgres does not know (`Europe/Zurihc`): refused with `invalid_timezone`, nothing written. (Task 5)

## File Structure

```
supabase/config.toml                      auth: signups off, email OTP on, custom template
supabase/templates/magic_link.html        code + link email
supabase/migrations/0001_foundation.sql   tables, helper functions, RLS
supabase/migrations/0002_invitations.sql  invitation functions
supabase/migrations/0003_groups.sql       group and membership functions
supabase/migrations/0004_avatars.sql      avatars bucket + policies
supabase/seed.sql                         demo group "The Thursday Club" (local only)
src/lib/supabase/{browser,server}.ts      anon clients (cookie session)
src/server/admin.ts                       service-role client (server only)
src/server/auth/request-code.ts           who may receive a sign-in code
src/lib/errors.ts                         error code → user copy
src/lib/validation.ts                     Zod schemas shared by forms and routes
src/proxy.ts                              session refresh + auth redirect
src/app/(auth)/sign-in/page.tsx           email → code entry
src/app/auth/confirm/route.ts             link landing (token_hash)
src/app/invite/[token]/page.tsx           invitation preview + accept
src/app/api/v1/auth/request-code/route.ts
src/app/api/v1/profile/avatar/route.ts
src/app/(app)/layout.tsx                  signed-in shell
src/app/(app)/groups/new/page.tsx
src/app/(app)/g/[groupId]/layout.tsx      tab bar + group switcher
src/app/(app)/g/[groupId]/{page,calendar/page,memories/page,ideas/page}.tsx
src/app/(app)/g/[groupId]/group/{page,members/page,invites/page,settings/page}.tsx
src/app/(app)/profile/page.tsx
src/components/ui/*                       shadcn primitives
src/components/{tab-bar,group-switcher,avatar,empty-state,page-header}.tsx
src/app/manifest.ts, public/icons/*       PWA manifest
tests/db/helpers.ts                       local-Supabase test harness
tests/db/*.test.ts                        database integration tests
tests/unit/*.test.ts
e2e/foundation.spec.ts, e2e/mailpit.ts
```

---

### Task 1: Project scaffold and test harness

**Files:** Create the Next.js app at repo root, `supabase/config.toml`, `.env.example`, `vitest.config.ts`, `playwright.config.ts`, `tests/db/helpers.ts`, `tests/db/harness.test.ts`, `scripts/dev-env.sh`.

**Interfaces — Produces:**
- npm scripts: `dev`, `build`, `typecheck`, `lint`, `test` (Vitest, unit + db), `test:e2e`, `db:reset` (`supabase db reset`), `env:local` (writes `.env.local` from `supabase status -o env`).
- Env names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL` (`http://localhost:3000`), `BOOTSTRAP_EMAIL`.
- `tests/db/helpers.ts`:
  - `admin: SupabaseClient` (service role)
  - `createUser(email: string): Promise<{ id: string; email: string; client: SupabaseClient }>` — creates a confirmed user with a random password via the admin API and returns a client signed in as that user.
  - `resetDb(): Promise<void>` — deletes all auth users and truncates every `public` table with cascade.
  - `expectError(p: PromiseLike<{ error: unknown }>, code: string): Promise<void>` — asserts the Postgres error message equals `code`.

- [ ] **Step 1:** Scaffold with `create-next-app` (TypeScript, Tailwind, App Router, `src/` dir, ESLint), init shadcn/ui, install `@supabase/supabase-js @supabase/ssr zod sharp lucide-react` and dev deps `vitest @playwright/test tsx`. Replace every version range with the exact installed version.
- [ ] **Step 2:** `supabase init`. In `config.toml`: `[auth] enable_signup = false`, `site_url = "http://localhost:3000"`, `[auth.email] enable_signup = false`, `enable_confirmations = false`, `otp_length = 6`, `otp_expiry = 600`. Run `supabase start`, then `npm run env:local`.
- [ ] **Step 3:** Write `tests/db/harness.test.ts`:

```ts
test('createUser returns a signed-in client', async () => {
  await resetDb()
  const u = await createUser('a@test.dev')
  const { data } = await u.client.auth.getUser()
  expect(data.user?.id).toBe(u.id)
})
```

- [ ] **Step 4:** Run `npm test` → FAIL (helpers missing). Implement `tests/db/helpers.ts`. Vitest config: db tests run in a single fork, serially.
- [ ] **Step 5:** Run `npm test` → PASS. Run `npm run typecheck && npm run build` → both succeed.
- [ ] **Step 6:** Commit `chore: scaffold app, local supabase, test harness`.

---

### Task 2: Foundation schema and group isolation

**Files:** Create `supabase/migrations/0001_foundation.sql`, `tests/db/isolation.test.ts`.

**Interfaces — Produces (exact names; later phases depend on them):**

```
profiles(id uuid pk → auth.users on delete cascade, email citext not null unique,
         display_name text not null check (char_length between 1 and 40),
         bio text check (char_length <= 160), avatar_path text,
         created_at timestamptz default now())
groups(id uuid pk default gen_random_uuid(), name text not null (1..60),
       description text (<=280), cover_path text,
       timezone text not null default 'Europe/Zurich',
       currency text not null default 'CHF' check (currency ~ '^[A-Z]{3}$'),
       created_by uuid → profiles, created_at timestamptz default now())
group_members(group_id → groups on delete cascade, user_id → profiles on delete cascade,
              role text check in ('owner','admin','member'), joined_at timestamptz default now(),
              primary key (group_id, user_id))
  unique index one_owner_per_group on (group_id) where role = 'owner'
group_invitations(id uuid pk, group_id → groups on delete cascade, token_hash text unique not null,
                  email citext, max_uses int not null default 1 check (between 1 and 50),
                  uses int not null default 0, expires_at timestamptz not null,
                  revoked_at timestamptz, created_by uuid → profiles, created_at)
audit_log(id bigint identity pk, group_id uuid → groups on delete cascade, actor_id uuid,
          action text not null, target jsonb not null default '{}', created_at)
rate_limits(key text, window_start timestamptz, count int, primary key (key, window_start))
```

Functions:
- `is_member(p_group uuid) returns boolean` — stable, security definer; true when `auth.uid()` is in the group.
- `has_role(p_group uuid, variadic p_roles text[]) returns boolean` — same, role in list.
- `shares_group(p_user uuid) returns boolean` — caller and `p_user` have a group in common, or are the same user.
- `log_audit(p_group uuid, p_action text, p_target jsonb) returns void` — not granted to `anon`/`authenticated`; called from other functions.
- `check_rate_limit(p_key text, p_max int, p_window_seconds int) returns boolean` — service role only; atomically increments the current window's counter and returns false once over `p_max`.
- Trigger on `auth.users` insert → insert `profiles` row with `display_name` = email local part (truncated to 40).

RLS (select only; no client writes on any of these tables):
- `profiles`: `shares_group(id)`.
- `groups`, `group_members`: `is_member(group_id)` (`groups.id`).
- `group_invitations`: `has_role(group_id, 'owner', 'admin')`.
- `audit_log`: `is_member(group_id)`.
- `rate_limits`: no policies.

- [ ] **Step 1:** Write `tests/db/isolation.test.ts`. Fixture inserted with `admin`: users A, B, C; group G1 (A owner, B member), group G2 (C owner).

```ts
test('members see only their own groups', async () => {
  const { data } = await B.client.from('groups').select('id')
  expect(data!.map(g => g.id)).toEqual([G1])
})
test('outsider cannot read a group by id', async () => {
  const { data } = await C.client.from('groups').select('id').eq('id', G1)
  expect(data).toEqual([])
})
test('outsider cannot read members, invitations or audit log of another group', async () => {
  for (const t of ['group_members', 'group_invitations', 'audit_log']) {
    const { data } = await C.client.from(t).select('*').eq('group_id', G1)
    expect(data).toEqual([])
  }
})
test('profiles are visible only to people who share a group', async () => {
  expect((await B.client.from('profiles').select('id').eq('id', A.id)).data).toHaveLength(1)
  expect((await C.client.from('profiles').select('id').eq('id', A.id)).data).toEqual([])
})
test('clients cannot write tables directly', async () => {
  const ins = await A.client.from('group_members').insert({ group_id: G2, user_id: A.id, role: 'member' })
  expect(ins.error).not.toBeNull()
  const upd = await B.client.from('group_members').update({ role: 'owner' }).eq('user_id', B.id).select()
  expect(upd.data ?? []).toEqual([])
})
test('plain members cannot read invitations', async () => {
  expect((await B.client.from('group_invitations').select('*')).data).toEqual([])
})
test('a second owner is rejected by the unique index', async () => {
  const { error } = await admin.from('group_members').insert({ group_id: G1, user_id: C.id, role: 'owner' })
  expect(error).not.toBeNull()
})
test('anonymous client reads nothing', async () => { /* anon client: groups, profiles → [] */ })
```

- [ ] **Step 2:** `npm test` → FAIL (relations missing).
- [ ] **Step 3:** Write `0001_foundation.sql` per the Interfaces block. `npm run db:reset`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: foundation schema with group isolation`.

---

### Task 3: Passwordless sign-in restricted to known and invited emails

**Files:** Create `src/lib/supabase/browser.ts`, `src/lib/supabase/server.ts`, `src/server/admin.ts`, `src/server/auth/request-code.ts`, `src/app/api/v1/auth/request-code/route.ts`, `src/app/auth/confirm/route.ts`, `src/app/(auth)/sign-in/page.tsx`, `src/proxy.ts` (name it `middleware.ts` if the installed Next version predates the rename), `supabase/templates/magic_link.html`, `src/lib/validation.ts`, `tests/db/request-code.test.ts`. Modify `supabase/config.toml` (`[auth.email.template.magic_link]` → the template file, subject "Your Next Up sign-in code").

**Interfaces:**
- Consumes: `check_rate_limit`, `admin` pattern from Task 1, `peek_invitation` (Task 4; until then treat every token as invalid — Task 4 wires it).
- Produces:
  - `decideCodeRequest(input: { email: string; inviteToken?: string }): Promise<'send_existing' | 'send_new' | 'deny'>` in `src/server/auth/request-code.ts`. Rules, in order: normalise email (trim, lowercase); existing auth user → `send_existing`; valid invitation token whose `email` is null or equals the email → `send_new`; email equals `BOOTSTRAP_EMAIL` and `groups` is empty → `send_new`; else `deny`.
  - `POST /api/v1/auth/request-code` body `{ email, inviteToken? }` (Zod). Always answers `200 { ok: true }` except `429 { error: 'rate_limited' }` and `400` on malformed input, so it never reveals whether an account exists. Limits: 5 per 15 min per email, 20 per 15 min per IP. On `send_new` it creates the user with the admin API (`email_confirm: true`), then for both send cases calls `signInWithOtp({ email, options: { shouldCreateUser: false } })`.
  - Email template contains `{{ .Token }}` (the 6-digit code) and a link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=…`.
  - `GET /auth/confirm` verifies `token_hash` server-side, sets the cookie session, redirects to `next` only when it is a same-origin path starting with `/`, else `/`.
  - Sign-in page: step 1 email, step 2 six-digit code via `supabase.auth.verifyOtp({ email, token, type: 'email' })`; carries `?invite=<token>` and `?next=` through.
  - Proxy: refreshes the session; unauthenticated requests to anything except `/sign-in`, `/auth/*`, `/invite/*`, `/api/v1/auth/*`, static assets and the manifest redirect to `/sign-in?next=<path>`.
  - `/` for a signed-in user redirects to their most recently joined group, or `/groups/new` when they have none.

- [ ] **Step 1:** Write `tests/db/request-code.test.ts` against `decideCodeRequest`:

```ts
test('unknown email without invitation is denied', …'stranger@test.dev' → 'deny')
test('existing user is allowed', … → 'send_existing')
test('existing user is matched ignoring case and spaces', …'  A@Test.dev ' → 'send_existing')
test('bootstrap email is allowed only while no group exists', …
  → 'send_new' with zero groups; after inserting a group and with no such user → 'deny')
test('rate limit trips on the sixth request in the window', async () => {
  for (let i = 0; i < 5; i++) expect(await rl('email:x@test.dev', 5, 900)).toBe(true)
  expect(await rl('email:x@test.dev', 5, 900)).toBe(false)
})
```

- [ ] **Step 2:** `npm test` → FAIL. Implement the files above. `npm test` → PASS.
- [ ] **Step 3:** Manual check with `npm run dev`: with `BOOTSTRAP_EMAIL=owner@test.dev`, request a code, read it in Mailpit (`http://127.0.0.1:54324`), type it in, land on `/groups/new`. A stranger's email shows the same "check your inbox" screen and Mailpit receives nothing.
- [ ] **Step 4:** Commit `feat: invite-only email code sign-in`.

---

### Task 4: Invitations

**Files:** Create `supabase/migrations/0002_invitations.sql`, `tests/db/invitations.test.ts`, `src/app/invite/[token]/page.tsx`. Modify `src/server/auth/request-code.ts` (use `peek_invitation`).

**Interfaces — Produces:**
- `create_invitation(p_group uuid, p_email citext default null, p_expires_hours int default 168, p_max_uses int default 1) returns table(id uuid, token text)` — owner/admin only (`forbidden`). Token = 32 random bytes, base64url; only `encode(digest(token,'sha256'),'hex')` is stored. `p_expires_hours` 1..720. Writes audit `invitation.created`.
- `revoke_invitation(p_id uuid) returns void` — owner/admin of that group; audit `invitation.revoked`.
- `peek_invitation(p_token text) returns table(group_name text, email citext, valid boolean)` — granted to `anon`; returns no row for an unknown token.
- `accept_invitation(p_token text) returns uuid` (group id) — authenticated. Locks the row `for update`. Errors: `invite_invalid`, `invite_revoked`, `invite_expired`, `invite_used` (uses ≥ max_uses), `invite_wrong_email` (invitation email set and ≠ caller's email). Already a member → return group id, consume nothing. Otherwise insert member with role `member`, increment `uses`, audit `member.joined`.
- `/invite/[token]`: shows the group name; signed out → "Sign in to join" to `/sign-in?invite=<token>&next=/invite/<token>`; signed in → "Join <group>" button calling `accept_invitation`, then redirect to `/g/<id>`. Invalid states show the mapped message and no button.

- [ ] **Step 1:** Write `tests/db/invitations.test.ts` (A owner of G1, B member of G1, C and D outsiders):

```ts
test('admin-created invitation lets an outsider join the right group as member')
test('plain member cannot create an invitation → forbidden')
test('revoked invitation fails → invite_revoked')
test('expired invitation fails → invite_expired')            // set expires_at in the past via admin
test('single-use invitation fails for the second person → invite_used')
test('two simultaneous accepts of a single-use invitation: exactly one succeeds')  // Promise.all C, D
test('email-bound invitation rejects another email → invite_wrong_email')
test('email-bound invitation matches ignoring case')          // invited 'C@Test.dev', user 'c@test.dev'
test('existing member accepting again gets the group id and uses stays unchanged')
test('unknown token → invite_invalid')
test('token is not stored in plain text', async () => {
  const { data } = await admin.from('group_invitations').select('token_hash')
  expect(data!.every(r => r.token_hash !== token && r.token_hash.length === 64)).toBe(true)
})
test('a user can belong to two groups after accepting a second invitation')
test('decideCodeRequest allows a new email with a valid token and denies it once revoked')
```

- [ ] **Step 2:** `npm test` → FAIL. Write the migration, `npm run db:reset`, wire `decideCodeRequest`. `npm test` → PASS.
- [ ] **Step 3:** Build the invite page. Commit `feat: expiring, revocable invitations`.

---

### Task 5: Groups, roles and membership

**Files:** Create `supabase/migrations/0003_groups.sql`, `tests/db/groups.test.ts`.

**Interfaces — Produces:**
- `create_group(p_name text, p_description text default null, p_timezone text default 'Europe/Zurich', p_currency text default 'CHF') returns uuid` — any authenticated user; caller becomes `owner`. Rate limit inside the function: a user may create at most 5 groups per day (`too_many_groups`).
- `update_group(p_group uuid, p_name text, p_description text, p_timezone text, p_currency text) returns void` — owner/admin; audit `group.updated`.
- Both validate the timezone with `exists (select 1 from pg_timezone_names where name = p_timezone)` → `invalid_timezone`.
- `set_member_role(p_group uuid, p_user uuid, p_role text) returns void` — owner only; `p_role` in (`admin`,`member`); target must not be the owner (`owner_required`); audit `member.role_changed`.
- `transfer_ownership(p_group uuid, p_new_owner uuid) returns void` — owner only; target must be a member; old owner becomes `admin`, in one statement order that never violates `one_owner_per_group`; audit.
- `remove_member(p_group uuid, p_user uuid) returns void` — owner removes anyone but themself; admin removes `member` only; otherwise `forbidden`; owner target → `owner_required`; audit `member.removed`.
- `leave_group(p_group uuid) returns void` — owner → `owner_required` unless they are the only member, in which case the group is deleted; audit `member.left`.
- `update_profile(p_display_name text, p_bio text) returns void`.

- [ ] **Step 1:** Write `tests/db/groups.test.ts`:

```ts
test('creator becomes owner and sees the group')
test('defaults are Europe/Zurich and CHF')
test('unknown timezone is refused and nothing is written → invalid_timezone')   // 'Europe/Zurihc'
test('member cannot update the group → forbidden; admin can')
test('owner promotes member to admin; admin cannot change roles → forbidden')
test('nobody can demote or remove the owner → owner_required')
test('admin can remove a member but not another admin → forbidden')
test('sole owner with other members cannot leave → owner_required')
test('transfer_ownership leaves exactly one owner and the old owner is admin')
test('member leaves and can no longer read the group')
test('last person leaving deletes the group')
test('role changes and removals appear in audit_log for members of that group only')
test('update_profile rejects an empty or 41-character display name')
```

- [ ] **Step 2:** `npm test` → FAIL. Write the migration, reset. `npm test` → PASS.
- [ ] **Step 3:** Commit `feat: group and membership functions`.

---

### Task 6: Design system and app shell

**Files:** `src/app/globals.css`, `src/app/layout.tsx`, `src/app/manifest.ts`, `public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon}.png`, `src/components/{tab-bar,group-switcher,avatar,empty-state,page-header}.tsx`, `src/app/(app)/layout.tsx`, `src/app/(app)/g/[groupId]/layout.tsx`, the four tab pages, `src/lib/errors.ts`, `tests/unit/errors.test.ts`.

**Interfaces — Produces:**
- CSS tokens (light and dark via `prefers-color-scheme`, overridable with `data-theme`): `--bg`, `--surface`, `--surface-2`, `--text`, `--text-muted`, `--border`, `--accent`, `--accent-contrast`, `--danger`, `--success`; radius `--r-card: 20px`, `--r-control: 14px`. Light: warm off-white background, near-black text, one saturated warm accent. System font stack (`-apple-system, …`). Builder picks exact values; body text contrast ≥ 4.5:1 in both themes.
- `<TabBar groupId>`: fixed bottom, five destinations in this order with these labels — Home `/g/[id]`, Calendar `/g/[id]/calendar`, Memories `/g/[id]/memories`, Ideas `/g/[id]/ideas`, Group `/g/[id]/group`; `padding-bottom: env(safe-area-inset-bottom)`; `aria-current="page"` on the active tab. On ≥ 900px it becomes a left rail.
- `<GroupSwitcher>`: in the header; lists the user's groups, current one checked, plus "New group".
- `<Avatar profile size>`: image when `avatar_path` is set, else initials on a colour derived from the user id.
- `<EmptyState icon title body action?>`.
- `src/app/(app)/g/[groupId]/layout.tsx` loads the group through RLS; when no row comes back it calls `notFound()` — a non-member sees the same 404 as a nonexistent id.
- Home in this phase: group name, member avatars, and an EmptyState "The weekly rotation hasn't started" with body "Invite at least 3 people, then an admin can start it." and an "Invite friends" action (admins/owner) linking to the invites page. Calendar, Memories, Ideas: an EmptyState each, naming what will appear.
- `messageFor(code: string): string` in `src/lib/errors.ts`, covering every code in this plan; unknown codes → "Something went wrong. Try again."
- `manifest.ts`: name "Next Up", `display: 'standalone'`, `start_url: '/'`, theme and background colours from the tokens; root layout sets `viewport-fit=cover` and the apple-touch icon.

- [ ] **Step 1:** `tests/unit/errors.test.ts`: every code listed in Tasks 3–5 maps to a non-default message; an unknown code maps to the default. Run → FAIL.
- [ ] **Step 2:** Implement tokens, components, layouts, pages, manifest, icons (simple generated mark; no third-party logo).
- [ ] **Step 3:** `npm test && npm run typecheck && npm run build` → pass. Manual: at 390×844 in light and dark, tab bar is reachable, nothing scrolls sideways, and a signed-in non-member opening `/g/<other id>` gets 404.
- [ ] **Step 4:** Commit `feat: design system, app shell, PWA manifest`.

---

### Task 7: Group, member, invitation and profile screens

**Files:** `src/app/(app)/groups/new/page.tsx`, `src/app/(app)/g/[groupId]/group/{page,members/page,invites/page,settings/page}.tsx`, `src/app/(app)/profile/page.tsx`, `src/app/api/v1/profile/avatar/route.ts`, `supabase/migrations/0004_avatars.sql`, `tests/db/avatars.test.ts`, `tests/unit/validation.test.ts`.

**Interfaces:**
- Consumes: all functions from Tasks 4–5, `messageFor`, components from Task 6.
- Produces:
  - Zod schemas in `src/lib/validation.ts`: `groupSchema` (name 1–60, description ≤ 280, timezone from `Intl.supportedValuesOf('timeZone')`, currency `/^[A-Z]{3}$/`), `profileSchema` (display name 1–40, bio ≤ 160), `inviteSchema` (optional email, expires hours ∈ {24, 72, 168, 720}, max uses 1–50).
  - Private bucket `avatars`, object path `<user_id>/avatar.webp`. Storage policy: select when `shares_group((storage.foldername(name))[1]::uuid)`; no client insert/update/delete.
  - `POST /api/v1/profile/avatar` (multipart `file`): authenticated; max 8 MB; accepts JPEG, PNG, WebP, detected from magic bytes, not the declared type; sharp `rotate()` → 512×512 cover → WebP (this drops EXIF/GPS); uploads with the service client; sets `profiles.avatar_path`. Errors `file_too_large`, `unsupported_image`. `DELETE` removes it.
  - `<Avatar>` gets its URL via `createSignedUrl(path, 3600)`.
  - Screens: **New group** (form → `create_group` → `/g/<id>`). **Group** tab: header card, links to Members, Invites (owner/admin), Settings (owner/admin), Leave group (confirm dialog). **Members**: list with role badges; owner sees Make admin / Make member / Transfer ownership / Remove; admin sees Remove on members; every destructive action confirms. **Invites**: create form, the new link shown once with Copy and the native share sheet (`navigator.share` when available), list of invitations with status (active, used n/m, expired, revoked) and Revoke. **Settings**: `update_group` form. **Profile**: avatar, display name, bio, email (read-only), groups list, Sign out.
  - Every form: disabled + spinner while pending, inline field errors from Zod, server error codes through `messageFor`.

- [ ] **Step 1:** Tests.

```ts
// tests/unit/validation.test.ts
test('groupSchema rejects Europe/Zurihc and accepts Europe/Zurich')
test('inviteSchema rejects 0 and 51 uses and an expiry of 5 hours')
// tests/db/avatars.test.ts  (objects uploaded with admin)
test('a group-mate can sign a URL for a member avatar')
test('a stranger cannot sign a URL for it')
test('a client cannot upload into the avatars bucket directly')
```

- [ ] **Step 2:** Run → FAIL. Implement migration, route, schemas, screens. Run → PASS; `typecheck` and `build` pass.
- [ ] **Step 3:** Commit `feat: group, member, invitation and profile screens`.

---

### Task 8: End-to-end flow, seed data, README

**Files:** `e2e/mailpit.ts`, `e2e/foundation.spec.ts`, `supabase/seed.sql`, `README.md`, `.claude/status.md`.

**Interfaces:**
- `e2e/mailpit.ts`: `latestCode(email: string): Promise<string>` — polls Mailpit's HTTP API on `127.0.0.1:54324` for the newest message to that address and returns the 6-digit code.
- Playwright config: mobile project (iPhone 14 viewport), `webServer` runs `npm run dev`, global setup runs `supabase db reset` and sets `BOOTSTRAP_EMAIL=owner@test.dev`.
- `seed.sql`: group "The Thursday Club" with 6 fictional members (`*@demo.nextup.test`), one owner, one admin. Applied by `db reset` locally only; README states it is demo data.

- [ ] **Step 1:** Write `e2e/foundation.spec.ts` (two browser contexts):

```
1. owner@test.dev requests a code, enters it, lands on /groups/new
2. creates "Go-Kart Crew", sees Home with the "rotation hasn't started" empty state
3. opens Group → Invites, creates a link, copies it
4. friend@test.dev (new context) opens the link, sees "Go-Kart Crew", signs in with a code, taps Join, lands on the group Home
5. owner's Members page lists both; owner makes friend an admin; badge updates
6. stranger@test.dev requests a code on /sign-in: UI shows the same inbox message, Mailpit has no mail for that address
7. owner revokes the link; opening it in a third context shows "This invitation was revoked" and no join button
8. friend opens /g/<random uuid> → 404
```

- [ ] **Step 2:** `npm run test:e2e` → fix what fails until it passes.
- [ ] **Step 3:** Write `README.md`: what the app is, prerequisites (Node, Docker, Supabase CLI), local run (`supabase start`, `npm run env:local`, `npm run dev`, where to read sign-in mail), tests, env variables, how bootstrap works, what phase 1 contains, what later phases add, hosted-Supabase setup as a later step.
- [ ] **Step 4:** Full gate: `npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build` → all pass. Write `.claude/status.md`. Commit `test: foundation end-to-end flow; docs`.
