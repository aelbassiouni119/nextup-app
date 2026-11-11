**Standing:** Phase 1 merged into `main`. Phase 2 (core weekly loop) finished and reviewed on branch `phase-2-core-loop` (not merged). Phases 3-5 not started.

**Done recently:**
- Whole weekly loop + review fixes (swap/deadline loopholes, late rounds, job isolation, reaching last week's vote)
- 269 unit/db tests + 2 browser scenarios, lint, typecheck, build all pass
- Dev server now on port 3210; browser tests on 3211; local sign-in code filled in automatically

**Next:**
- Merge `phase-2-core-loop` into `main` once the owner agrees
- Phase 3 plan: photos, galleries, timeline, passkey vault
- Deferred minors: docs/superpowers/plans/2026-11-12-phase-2-ledger.md

**Blocked / needs the user:**
- Merge decision
- A leftover dev server of this project (pid 62688) may still be on port 3000 next to ~/next-up's; I was not allowed to stop it
- Never touch ~/next-up; never kill by port
