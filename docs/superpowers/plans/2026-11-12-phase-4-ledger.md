# SDD ledger — plan: docs/superpowers/plans/2026-11-12-phase-4-checkin-push.md
Setup: Ruling: plan executed without a separate approval stop (owner: "merge and build the rest of the phases"); branch phase-4-checkin-push.
Pre-flight: T2 consumes T1's functions (start_checkin, issue_checkin_challenge, redeem_checkin, my_attendance); T4 consumes T3's routes and tables — names checked. run_due_jobs gains steps in T1 (and phase 5): Ruling: step list moves into one function (job_step_list) that later migrations replace, instead of re-creating the runner. (A table was tried first: the test reset truncates every public table, which emptied it.)
Task 1: Ruling: redeem_checkin returns refusals as a normal answer ({result:'refused', reason}) instead of raising — a raised error rolls back the rate-limit counter, so wrong codes would never be counted — cost: callers check result.
Task 1: Ruling: check-in tokens are stored as they are (not hashed): the organizer's screen needs the same code back while it is fresh; they live 20 s, work once, and the table is unreadable by clients.
Task 1: complete (commits 0a3b7ee..27ddba6, tests: npm test →    Duration  82.01s (transform 323ms, setup 0ms, collect 755ms, tests 81.02s, environment 0ms, prepare 33ms))
Task 2: complete (commits 27ddba6..ffe875b, tests: npm test →    Duration  125.94s (transform 329ms, setup 0ms, collect 770ms, tests 124.93s, environment 0ms, prepare 32ms))
Task 3: Ruling: muted kinds are limited to a known list in the app (KIND_GROUPS); the database only bounds the array — security notices (passkey_*, photo_reported) are always pushed.
Task 3: Ruling: a push subscription belongs to whoever signed in on the device last (endpoint is unique; saving it moves it).
Task 3+4: Ruling: tasks 3 and 4 are committed together (endpoints and the screens that call them).
Task 3: complete (commits ffe875b..004b99c, tests: npm test →    Duration  115.13s (transform 355ms, setup 0ms, collect 778ms, tests 114.11s, environment 0ms, prepare 30ms))
Task 4: complete (commits 004b99c..004b99c, tests: npx vitest run tests/unit →    Duration  1.59s (transform 57ms, setup 0ms, collect 170ms, tests 1.26s, environment 0ms, prepare 31ms))
Task 5: Ruling: push cannot be exercised end to end in a headless browser (it always reports notifications as blocked and has no push service) — the browser test covers the blocked state, the service worker, saving settings and the endpoint guard; delivery is covered by database tests with a recording sender — cost if wrong: a real-device push problem shows only on a phone.
Task 5: Found+fixed: browser test files depended on run order (leftover groups made the bootstrap sign-in fail; notification counts were global) — each file now resets the database first.
Task 5: complete (commits 004b99c..c937475, tests: npm test →    Duration  66.63s (transform 335ms, setup 0ms, collect 742ms, tests 65.67s, environment 0ms, prepare 31ms))
Final review: fresh reviewer (most capable model), verdict "ready with fixes": 0 Critical, 8 Important, 14 Minor. Check-in judged correct on all five focus points.
Final: fixed I1 signed-out device kept receiving the previous person's pushes; next person saw a false "On" — sign-out now removes the device first; the settings screen re-registers the browser's subscription under whoever is signed in (no automated test: needs a real push subscription)
Final: fixed I2 delivery would POST to any https address — only the browsers' push services are accepted (database and again at send time), key sizes checked, 10 devices per person, 5-second timeout, test endpoint rate limited; "only real push services…" and "at most ten devices" RED→GREEN
Final: fixed I3 delivery ignoring query errors / one bad row aborting the batch — claims are given back and the run fails loudly if settings or devices cannot be read; each notification is handled in its own try/catch; an uninterpretable timezone counts as no quiet hours; RED→GREEN
Final: fixed I4 held notifications blocking the queue — a held row is set aside for 15 minutes and skipped by the claim; "many notifications held for people asleep…" RED→GREEN; hold-then-drop after 12 hours pinned
Final: fixed I5 photo-move repair only ran when a push was pending — the trigger now also fires when a move needs finishing; RED→GREEN
Final: fixed I6 permission asked after two awaits — asked first thing on the tap; worker registered when the screen opens (real-iPhone behaviour still unverified)
Final: fixed I7 notification tap might not open the right screen — focus, then navigate inside try/catch, else open a window; links limited to app paths (no automated test: a headless browser cannot receive a push)
Final: fixed I8 test gaps — cancel case, 404, gone+failing devices, typed code for another group's event, stale code with the same digits, organizer-only code endpoint (browser), deterministic Camera-app page check, rate-limit test no longer depends on the minute boundary
Final: fixed minors: expire_checkin_sessions takes the group lock; six digits from the cryptographic generator; strict UUID pattern; job_step_list stable; board distinguishes ended / signed out / passing error; QR no longer a live region; muted kind length bounded; proxy matcher anchored
Final: Ruling: no separate AttendanceVerifier TypeScript interface (design §5 named one) — the reusable contract is the database function redeem_checkin(code) plus start/issue/end, which a native app calls unchanged; described in docs/native-ios-roadmap.md — cost if wrong: a thin wrapper later.
Final: Ruling (declined-to-judge items): a check-in started by accident with no scans makes the unmarked "missed" (design 3.5 says so; the organizer can correct by hand); a self check-in overrides a manual "missed" on an open event; an excused member who turns up cannot check in (organizer marks them by hand); a notification with no device at the time is not replayed when push is enabled later — left as is.
Final: minor (deferred): a check-in session started early carries over if the group later moves the event's date
Final: minor (deferred): pg_net failures (wrong secret, timeout) are visible only in pg_net's own response table
Final: minor (deferred): no handling of the browser replacing its push subscription by itself (pushsubscriptionchange); iPadOS in desktop mode gets "unsupported" instead of the install guide
Final: minor (deferred): no screen to change the timezone used for quiet hours (taken from the first group)
Final: minor (deferred): unpushed rows older than 12 hours stay in the outbox index
Final: minor (deferred): confirmation message may not be announced by screen readers (inserted already filled)
Final: minor (deferred): camera QR scanning (jsQR) and real push delivery are not covered by any automated test
