# SDD ledger — plan: docs/superpowers/plans/2026-11-12-phase-5-extras.md
Setup: Ruling: branch phase-5-extras is stacked on phase-4-checkin-push while phase 4 is under review; phase 4's review fixes land on this branch and both merge together — cost: one combined merge.
Pre-flight: T1 adds category to proposals/events (consumed by T2 recap); T2 adds a job step via job_step_list() (from phase 4); T4 consumes leave_group/handle_member_departure — names checked.
Task 1: Ruling: category is added by wrapping the existing draft function (renamed to save_proposal_draft_core) and a trigger that copies it to the event — avoids re-creating two long functions — cost: one indirection.
Task 1: Ruling: ideas have no photo (plan/master prompt listed an optional photo) — the gallery already holds photos and an idea can carry a link — cost if wrong: add an optional image later.
Task 1: complete (commits 6e52253..1db4b5e, tests: npm test →    Duration  122.50s (transform 343ms, setup 0ms, collect 771ms, tests 121.48s, environment 0ms, prepare 31ms))
Task 2: Ruling: recap entry is a row per recap year on the Memories screen (no January-March banner on Home) — one place to find it; the January notification links straight to it — cost: none.
Task 2: complete (commits 1d35ae0..1eab022, tests: npm test →    Duration  133.97s (transform 364ms, setup 0ms, collect 799ms, tests 132.92s, environment 0ms, prepare 31ms))
Task 3: Note: the album tests were written together with the migration and passed on their first run (no RED run observed); they pin the validation table.
Task 3: Ruling: the download route answers with a redirect to a signed link; the Share button fetches through it, which requires the storage host to allow cross-origin reads (true for local Supabase; unverified for hosted) — falls back to plain download otherwise.
Task 3: complete (commits 1eab022..30ecb36, tests: npm test →    Duration  103.02s (transform 370ms, setup 0ms, collect 827ms, tests 101.95s, environment 0ms, prepare 32ms))
Task 4: Found+fixed: the export leaked another member's absence reason through the text of a received notification — notifications are exported without their text; test RED→GREEN.
Task 4: Ruling: attendance rows of a deleted account are removed with the profile (cascade), so group totals for past activities drop by that person — simpler and more private than keeping anonymous rows — cost if wrong: past recaps change slightly.
Task 4: complete (commits 30ecb36..9ea8787, tests: npm test →    Duration  146.70s (transform 373ms, setup 0ms, collect 848ms, tests 145.61s, environment 0ms, prepare 31ms))
Task 5: Found+fixed: group settings/creation form rendered a different timezone list on server and browser (hydration error; the form was rebuilt and typed input lost) — list now filled in by the browser only; extras browser test fails on any browser error, RED→GREEN.
Task 5: Ruling: Home has no recap banner; the recap rows live on Memories and the January notification links to it (plan mentioned Home in the file list only) — cost: none.
Task 5: Note: the Next.js dev-mode issue badge covers the recap's Previous button at the bottom left in development only.
Task 5: complete (commits 9ea8787..5877366, tests: npm test →    Duration  77.94s (transform 367ms, setup 0ms, collect 786ms, tests 76.93s, environment 0ms, prepare 31ms))
Task 5: Note: vault browser test raced page activation on a cold compile (file chosen before the upload control reacted) — test now waits for the page; not a product change.
Final review: fresh reviewer (most capable model), verdict "ready with fixes": 0 Critical, 5 Important, 12 Minor. No privacy leak found; phase 4 fixes judged sound.
Final: fixed I1 photo files of a deleted solo group stayed in storage — deleteAccount removes both buckets' folders for groups that went with the person — "a deleted solo group leaves no photo files behind" RED→GREEN, suite 424/424
Final: fixed I2 remove_from_all_groups decided from counts read before the lock, in arbitrary lock order — locks all groups in id order first, re-reads role and count under the lock (no RED test: a race cannot be reproduced deterministically; existing deletion tests stay green)
Final: fixed I3 export silently cut at 1000 rows and swallowed query errors — paged, throws on any error — "the export is complete even with more rows than one page" RED→GREEN
Final: fixed I4 photo Share likely refused on iPhone after a slow fetch — the fetched file is kept and the person is asked to tap Share once more; file type taken from the download (no automated test: needs a real phone's share sheet)
Final: fixed I5 test gaps — photographer/idea_machine positive and tie, six highlights spread, memorable order, recap_years, userinfo/port URLs on both allowlists, a notification that cannot be marked sent (these passed on first run: they pin existing behaviour); not added: idea edited between viewing and using, auth-step failure during deletion
Final: Ruling: the Memories row for the running year reads "<year> so far" instead of "Your <year> recap" (reviewer disagreed with listing the unfinished year as a recap) — cost: none.
Final: Ruling (declined-to-judge items): members can see each other's email in member lists (phase 1 behaviour, kept: it is an invite-only friend group); no re-authentication before account deletion beyond typing the email; a deleted person's token is valid up to an hour but reaches nothing; old notifications are never purged — left as is.
Final: minor (deferred): use_idea uses the idea as it is now (edited text arrives without notice) and overwrites an existing draft's fields without asking
Final: minor (deferred): announce_recaps computes the full recap for every group every 5 minutes in January before its dedupe check
Final: minor (deferred): expire_checkin_sessions now locks every group on every job run, also those without an open check-in
Final: minor (deferred): push is switched off on the device before account deletion is confirmed (an owner who is refused loses push there)
Final: minor (deferred): signing out while offline skips the browser unsubscribe, so the previous person's pushes can keep arriving
Final: minor (deferred): recap deck accessibility — slide changes not announced, page behind stays reachable, long awards slide can clip, duplicate titles share a key, any share error treated as "closed"
Final: minor (deferred): service worker accepts a link starting "/\" (links are server-built today)
Final: minor (deferred): favorites query on Ideas is not limited to the group and is capped at 1000 rows
Final: minor (deferred): a device taken over from another account can be evicted at once by the ten-device cap
Final: minor (deferred): account delete endpoint relies on SameSite cookies and the typed email; no explicit Origin check
Final: minor (deferred): no database check constraint on the album link column
Final: minor (deferred): a double tap on favorite can show a raw error
Final: minor (deferred): leaving a group as its last member (existing leave_group) also leaves photo files in storage
Final: Note: final gate on a0ed0d1 + test filter: npm test 424/424 (86 s); browser suite 8/8. Other runs the same hour failed on timeouts only, a different test each time, while an unrelated runaway process (stuck plugin-marketplace git, not part of this project) loaded the machine.
Final: Note (unresolved): one loaded run logged a browser error 'The provided value is non-finite' in the foundation and loop scenarios; not reproduced in three later runs; source unknown.
