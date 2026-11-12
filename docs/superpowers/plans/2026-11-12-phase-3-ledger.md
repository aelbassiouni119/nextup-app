# SDD ledger — plan: docs/superpowers/plans/2026-11-12-phase-3-memories.md
Setup: Ruling: owner said "merge and build the rest of the phases" — plans for phases 3-5 are written and executed without a separate approval stop; each phase still gets its own independent review — cost if wrong: owner sees a decision late; all rulings are listed in the final message.
Setup: Ruling: plain branch phase-3-memories (no worktree), as before.
Pre-flight: T2 consumes media_assets columns from T1; T3 consumes vault tables from T1; T4/T5 consume routes from T2/T3 — names checked. T6 needs a Chromium project for the virtual authenticator.
Task 1: complete (commits a985f0a..a08c20d, tests: npm test →    Duration  75.23s (transform 271ms, setup 0ms, collect 533ms, tests 74.43s, environment 0ms, prepare 44ms))
Task 2: complete (commits a08c20d..c160481, tests: npm test →    Duration  114.41s (transform 280ms, setup 0ms, collect 580ms, tests 113.59s, environment 0ms, prepare 31ms))
Task 3: Ruling: unlock sessions are bound to the device's sign-in session (session_id claim), not just the user — unlocking on one phone must not unlock another device on the same account — cost: none.
Task 3: Ruling: session and challenge logic lives in SQL functions (0015) so it uses the database clock and is atomic; added passkey removal endpoint and enrolment cancel.
Task 3: complete (commits c160481..8ba2ed5, tests: npm test →    Duration  69.71s (transform 330ms, setup 0ms, collect 620ms, tests 68.86s, environment 0ms, prepare 31ms))
Task 4: complete (commits 8ba2ed5..7259a18, tests: npm test →    Duration  99.78s (transform 288ms, setup 0ms, collect 565ms, tests 98.98s, environment 0ms, prepare 32ms))
Task 5: complete (commits 7259a18..bd4fbc8, tests: npm test →    Duration  81.14s (transform 289ms, setup 0ms, collect 576ms, tests 80.33s, environment 0ms, prepare 33ms))
Task 6: Found+fixed: photo action sheet was outside the lightbox and therefore inert — now rendered through the lightbox's controls slot; e2e RED→GREEN.
Task 6: Found+fixed: 'fresh sign-in' for passkey setup compared against the movable database clock — now real time; unit test added.
Task 6: Ruling: passkey e2e runs in a separate Chromium project (virtual authenticator is CDP-only); WebKit/iPhone passkey behaviour is not covered by a test — cost if wrong: an iOS-specific passkey quirk would only show on a real phone.
Task 6: complete (commits bd4fbc8..4a247fd, tests: npm test →    Duration  53.19s (transform 250ms, setup 0ms, collect 480ms, tests 52.50s, environment 0ms, prepare 31ms))
Final review: fresh reviewer (most capable model), verdict "not ready": 1 Critical, 9 Important, ~13 Minor.
Final: fixed C1 passkey removal without a device check reset the account to the easy first-device rule — "a passkey can only be removed from a device that has just unlocked" + "removing every passkey does not bring back the easy first-device rule" RED→GREEN; suite 338/338
Final: fixed I1 (part) "recent sign-in" judged per device session, and every added device notifies the account — "the sign-in a device shows is its own" RED→GREEN
Final: Ruling: I1 (rest) the FIRST passkey of an account still needs no 24-hour wait — otherwise nobody could open the hidden gallery on the day they join — residual risk: control of the email of a member who never enrolled opens that group's hidden gallery at once. Documented in README; raised to the owner.
Final: fixed I2 hide/unhide could report success with files still in the open bucket — moves are locked per photo, every step is checked, bucket only changes once the source is verifiably empty, reconcileMoves() finishes interrupted moves; 3 tests RED→GREEN
Final: fixed I3 unlocked screen outliving its session — content is blanked locally first, the screen re-checks with the server on show/restore, leaving the screen ends the session, vault files stored with no caching
Final: fixed I4 hidden thumbnails dying after 60s — fetched per tile when it comes into view; no hidden links are rendered by the server any more; covered by the passkey browser test
Final: fixed I5 huge HEIC decoded without a limit — declared size read from the file first, 50 MP cap for all formats, sizes produced one at a time; 2 tests RED→GREEN
Final: fixed I6 uploads over 10 MB cut off by the proxy — proxyClientMaxBodySize 26mb; 12 MB upload in the browser test RED→GREEN. Vercel's own 4.5 MB limit remains (README).
Final: fixed I7 passkey verification untested on the server — software authenticator in tests: replay, wrong challenge, wrong origin/site, no user verification, other person's key, wrong key, counter going backwards; 9 tests (they passed on first run: the verification code was already correct; they pin it)
Final: fixed I8 delete removing the row when file removal failed — row goes only after both buckets are verifiably empty (no failing-storage test: cannot be simulated locally)
Final: fixed I9 removal requests could not be acted on — admin page with photo, reason, delete/keep; reports on hidden photos invisible to admins who have not unlocked; RED→GREEN
Final: fixed minors: malformed enrol body no longer creates a request; admin deleting someone's photo is audit-logged; counter/session errors checked; clearer upload messages
Final: minor (deferred): one passkey challenge per person and kind (two devices unlocking in the same seconds cancel each other)
Final: minor (deferred): no rate limit on the vault endpoints or enrolment requests
Final: minor (deferred): uploader on "All photos" has no caption/activity fields (set afterwards in the viewer)
Final: minor (deferred): gallery lists at most 500 photos, no paging
Final: minor (deferred): photo action sheet has no focus trap or Escape key; "Move to hidden" has no confirmation
Final: minor (deferred): files orphaned if the server dies mid-upload; no sweeper; buckets have no allowed-type list
Final: minor (deferred): HEIC conversion runs on the server's main thread (a large one blocks other requests for a few seconds)
Final: minor (deferred): unlock rows of a signed-out device linger until they expire (≤5 min)
