**Standing:** Phase 1 merged into `main`. Phase 2 (core weekly loop) built on branch `phase-2-core-loop`; all checks green; independent review in progress.

**Done recently:**
- Whole weekly loop: rotation, proposals, voting, volunteers/swaps, absences, attendance, suspensions, stats, calendar/.ics, in-app notifications, 5-minute job
- 250 unit/db tests + 2 browser scenarios passing (local Supabase, ports 553xx)

**Next:**
- Apply review findings, then merge `phase-2-core-loop` into `main` (owner decides)
- Phase 3 plan: photos, galleries, timeline, passkey vault

**Blocked / needs the user:**
- Merge decision after the review
- Hosted Supabase + SMTP before deploying (not needed for Phase 3)
- Never touch ~/next-up (someone else's)
