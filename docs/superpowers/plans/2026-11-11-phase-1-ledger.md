# SDD ledger — plan: docs/superpowers/plans/2026-11-11-phase-1-foundation.md
Setup: Ruling: plain branch phase-1-foundation instead of a git worktree — repo is brand new with no code on main and local Supabase is bound to this directory — cost if wrong: none, main untouched.
Pre-flight: T3 consumes peek_invitation (T4) — plan already says stub as invalid until T4; ok. T3/T4/T5 error codes consumed by T6 messageFor — consistent. T7 consumes shares_group (T2) for storage policy — signature matches. T8 consumes sign-in UI + Mailpit port 54324 — verify port at T1.
Task 1: Ruling: local Supabase ports moved 543xx→553xx (API 55321, DB 55322, Mailpit 55324) — FamHub's local stack owns the defaults and must not be stopped — cost if wrong: none; plan's 54324 references become 55324.
Task 1: Ruling: cacheComponents/partialPrefetching (create-next-app defaults) turned off — every screen is per-user dynamic; session reads would each need Suspense plumbing — cost if wrong: lose static-shell prefetch, can be re-enabled later.
Task 1: Ruling: test users sign in with admin-generated one-time tokens, not random passwords (plan said password) — keeps accounts passwordless everywhere; [auth.email] enable_signup must stay true or GoTrue disables email login entirely, global [auth] enable_signup=false blocks sign-ups — cost if wrong: none.
Task 1: Ruling: added 'postgres' dev dependency + DATABASE_URL for resetDb truncation — supabase-js cannot truncate — cost: one dev dep.
Task 1: complete (commits de5ff58..0ae478b, tests: npm test →    Duration  311ms (transform 23ms, setup 0ms, collect 57ms, tests 129ms, environment 0ms, prepare 34ms))
Task 2: complete (commits 0ae478b..ffd2089, tests: npm test →    Duration  518ms (transform 24ms, setup 0ms, collect 62ms, tests 339ms, environment 0ms, prepare 33ms))
Task 3: Ruling: emailed link lands on a /auth/confirm PAGE with a Continue button (plan said GET route) — mail scanners prefetch links and would burn the one-time token — cost if wrong: one extra tap.
Task 3: Ruling: UI uses shadcn token names (background, card, primary, muted, destructive…) instead of the plan's --bg/--surface names — shadcn components depend on them — cost: none.
Task 3: Ruling: /groups/new is a temporary stub until Task 7 so the entry redirect resolves.
Task 3: complete (commits ffd2089..f3aa60f, tests: npm test →    Duration  830ms (transform 47ms, setup 0ms, collect 110ms, tests 602ms, environment 0ms, prepare 31ms))
Task 4: Ruling: peek_invitation also returns 'reason' (invite_revoked/expired/used) and p_email is text not citext — the invite page must say why a link is dead; text param trims/lowercases cleanly — cost: none.
Task 4: Ruling: already-a-member check runs before revoked/expired/used checks — a member re-opening their old link should land in the group, not see an error — cost: none.
Task 4: Ruling: src/lib/errors.ts + its test pulled forward from Task 6 (invite page needs messageFor); create_invitation rate-limited 30/hour/user (rate_limited).
Task 4: complete (commits f3aa60f..1c7a9ba, tests: npm test →    Duration  3.74s (transform 75ms, setup 0ms, collect 171ms, tests 3.43s, environment 0ms, prepare 36ms))
Task 5: Ruling: added codes not_a_member (target/leaver not in group) and invalid_input for bad names/currency/role — plan named only forbidden/owner_required/invalid_timezone — cost: none.
Task 5: complete (commits 1c7a9ba..4a2d79a, tests: npm test →    Duration  6.23s (transform 81ms, setup 0ms, collect 171ms, tests 5.93s, environment 0ms, prepare 31ms))
Task 6: Ruling: dark mode follows the device (prefers-color-scheme) only; no data-theme manual override yet — nothing in phase 1 sets it — cost: add a toggle later.
Task 6: Ruling: manual 390px visual check deferred to Task 8, where Playwright drives a signed-in session and screenshots are taken.
Task 6: complete (commits 4a2d79a..d3e9bc0, tests: npm test →    Duration  6.42s (transform 79ms, setup 0ms, collect 164ms, tests 6.09s, environment 0ms, prepare 35ms))
Task 7: Ruling: image handling extracted to src/server/images.ts with its own unit tests (EXIF strip, magic bytes, truncated file, 8MB) — route handlers are awkward to unit test — cost: none.
Task 7: Ruling: an email-bound invitation is always single-use (People field locked to 1) — a link reserved for one address cannot sensibly admit several people.
Task 7: complete (commits d3e9bc0..e83433c, tests: npm test →    Duration  6.58s (transform 80ms, setup 0ms, collect 214ms, tests 6.23s, environment 0ms, prepare 32ms))
Task 8: Ruling: demo data is a script (npm run seed:demo, admin API) not supabase/seed.sql — auth users cannot be created cleanly from SQL — cost: one extra command.
Task 8: Ruling: e2e fails on browser errors (hydration); WebKit 'Load failed' from navigation-cancelled requests is filtered as noise — cost if wrong: a real failed fetch could hide; UI assertions still catch its effect.
Task 8: Found+fixed: hydration mismatch in invitations list (Intl date formatting differs Node vs WebKit) — status and date text now computed server-side; e2e RED→GREEN.
Task 8: Found+fixed: avatar upload covered end-to-end (upload, fake image refused, group-mate sees signed image).
Task 8: complete (commits e83433c..e985a08, tests: npm test →    Duration  6.10s (transform 88ms, setup 0ms, collect 214ms, tests 5.76s, environment 0ms, prepare 31ms))
Final review: fresh reviewer (most capable model), verdict "ready with fixes": 0 Critical, 5 Important, 10 Minor.
Final: fixed I1 ownerless-group races — ownership.test.ts (4 tests) RED→GREEN: group row lock before every role read, promotion row-count check, deferred owner-invariant trigger; suite 104/104
Final: fixed I2 accounts usable before email proven — request-code.test.ts pending/purge/cap tests RED→GREEN: never-signed-in accounts need a live invitation each time, purged after 1h, 60 new accounts/day per link; suite 104/104
Final: fixed I3 lockout + IP spoofing — "hammering someone's address", "one network address", "caller's address" tests RED→GREEN: per-email limit drops silently, IP from x-real-ip/last XFF hop, GoTrue max_frequency 60s, "I already have a code" path; suite 104/104
Final: fixed I4 timing enumeration — "reply comes back before any email is sent" RED→GREEN (send deferred via after()); direct-GoTrue enumeration documented as residual risk in README
Final: fixed I5 untested security behaviour — signup-closed.test.ts (closed sign-up, no password login, internal + anon RPC grants) and e2e emailed-link sign-in + replay. NOTE: closed-sign-up, grant and link tests passed on first run (they pin existing behaviour; not RED-first).
Final: fixed M1 (admin demoting owner now owner_required, test RED→GREEN) and M10 (on conflict in accept_invitation) while rewriting those functions.
Final: Ruling: Task 4 ruling "member check before revoked/used" is only true at the database function; the invite page still shows the error to a member (M2) — fixing it needs a mutating call during page render — cost: a member tapping an old link sees "already used" plus a button to their groups. Documented in README.
Final: Ruling: migrations 0001–0003 edited in place rather than adding a new migration — nothing has ever been deployed — cost if wrong: none locally.
Final: Ruling (declined-to-judge items): group-mates can read each other's email via the API; a removed member can rejoin through a still-valid multi-use link; anyone with an account can create groups — all left as is; spec is silent and the group is a circle of friends — cost if wrong: tighten in a later phase.
Final: minor (deferred): M3 create_invitation accepts an email-bound invitation with max_uses > 1 and does not validate email format (UI prevents both)
Final: minor (deferred): M4 avatar route ignores profile-update/storage-remove errors; no upload rate limit
Final: minor (deferred): M5 profiles.email not synced if the auth email changes (no in-app email change exists)
Final: minor (deferred): M6 Postgres accepts timezone names Intl rejects (e.g. via direct RPC), which would break date formatting for that group
Final: minor (deferred): M7 Field hint/error text not linked to inputs with aria-describedby
Final: minor (deferred): M8 clipboard rejection not caught; no resend-code control
Final: minor (deferred): M9 no security headers (CSP, frame-ancestors, Referrer-Policy) — add before hosting
Final: minor (deferred): deleting an owner's auth user is now blocked by the owner trigger while the group has other members — handle with Phase 5 account deletion
