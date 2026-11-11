**Standing:** Phase 1 merged into `main`. Phase 2 (core weekly loop) plan written on branch `phase-2-core-loop`, awaiting owner review. No Phase 2 code yet.

**Done recently:**
- Invite-only email-code sign-in, groups, roles, invitations, profiles + avatars, app shell/PWA manifest
- Independent review: 5 Important findings fixed (ownership races, sign-in hardening, security tests)
- Gate green: lint, typecheck, 104 unit/db tests, 1 browser e2e, build (local Supabase, ports 553xx)

**Next:**
- Owner reviews docs/superpowers/plans/2026-11-12-phase-2-core-loop.md, then execute it (native)
- Write and execute the Phase 2 plan: rotation, voting, absence requests, suspensions, stats, calendar
- Deferred minors listed in docs/superpowers/plans/2026-11-11-phase-1-ledger.md

**Blocked / needs the user:**
- Phase 2 plan approval
- Hosted Supabase project + SMTP provider before deploying (not needed for Phase 2)
- Never touch ~/next-up (someone else's)
