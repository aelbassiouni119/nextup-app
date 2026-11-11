**Standing:** Phase 1 (Foundation) finished and reviewed on branch `phase-1-foundation` (not merged to `main`). Phases 2-5 not started.

**Done recently:**
- Invite-only email-code sign-in, groups, roles, invitations, profiles + avatars, app shell/PWA manifest
- Independent review: 5 Important findings fixed (ownership races, sign-in hardening, security tests)
- Gate green: lint, typecheck, 104 unit/db tests, 1 browser e2e, build (local Supabase, ports 553xx)

**Next:**
- Merge `phase-1-foundation` into `main` once the owner agrees
- Write and execute the Phase 2 plan: rotation, voting, absence requests, suspensions, stats, calendar
- Deferred minors listed in docs/superpowers/plans/2026-11-11-phase-1-ledger.md

**Blocked / needs the user:**
- Merge decision for the branch
- Hosted Supabase project + SMTP provider before deploying (not needed for Phase 2)
- Never touch ~/next-up (someone else's)
