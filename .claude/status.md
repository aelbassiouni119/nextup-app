**Standing:** All five phases built and reviewed; runs locally only (nothing deployed, nothing tried on a real iPhone).

**Done recently:**
- Phase 4 (QR check-in, push) and Phase 5 (ideas, yearly recap, Apple album link, data export, account deletion) built; both independently reviewed, findings fixed
- 424 unit/database tests, 8 browser scenarios; lint, typecheck, build green
- Docs: README (all phases), docs/account-deletion-policy.md, docs/native-ios-roadmap.md

**Next:**
- Try on a real iPhone: passkeys, push, camera QR, share sheet, Home Screen install
- Hosted Supabase + Vercel (README "Deploying"); choose the final domain before anyone sets up passkeys
- Deferred minors: docs/superpowers/plans/2026-11-12-phase-{2,3,4,5}-ledger.md

**Blocked / needs the user:**
- Decide: should an account's first passkey also need a 24-hour wait? (today: no)
- Never touch ~/next-up; never kill by port (dev 3210, tests 3211)
