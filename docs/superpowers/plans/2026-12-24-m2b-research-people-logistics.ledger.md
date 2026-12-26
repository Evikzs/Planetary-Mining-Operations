# SDD ledger — plan: docs/superpowers/plans/2026-12-24-m2b-research-people-logistics.md
Resume note (2026-12-26): the ledger of tasks 1-19 lived in the git-ignored workspace of an earlier container and is gone. Tasks 1-19 (E1-E19) are taken as complete from git: 047f10c..cd2104a, CI green on dbd0a63. Their rulings survive only in commit messages and in section 10 of the design.
Resume: Ruling: work continues on claude/wonderful-johnson-l48jex (this session's branch), fast-forwarded from d8fb46d to 25769a4 (claude/dreamy-planck-swhz2p), because the terraforming docs and all of M2b exist only there — cost if wrong: none, the move was a fast-forward.
Resume: Ruling: T1 (terraforming) is not built in this run — its design says "Do not build before that review" and CLAUDE.md says the same; the owner's message asks to be mindful of it, it does not approve it — cost if wrong: one message of delay.
Pre-flight: E20 -> E21 AwaySummary fields (nodesDone, trained, hauledKg, licencesLost) — E21 only documents them — clean.
Pre-flight: E15-E18 -> E21 e2e helpers in e2e/research.spec.ts, e2e/haulage.spec.ts — E21 adds two tests to research.spec.ts — clean.
Baseline: 887/887 tests pass at 25769a4, tsc and eslint clean, prettier fails on CLAUDE.md only (that is the red CI check on dreamy-planck).
Baseline: npm run bot passes (8 s); CLAUDE.md formatted and committed (cedaffc), so the check job is green again.
Task 20: measured (one game day of fine ticks, quiet machine): base 9318a29 old bench median 1.32-1.33 ms, slowest 12.3-12.8; new bench with 75 haulers, 288 courses, labs, care, licences median 1.23-1.24 ms, slowest 11.4-11.6. Worst case with 25 haulers waiting every tick: median 1.35 ms (haulage 0.11 ms). Nothing costs more than 10%, so no optimisation was needed.
Task 20: Ruling: AwaySummary also gains sectionsWon, which the plan does not name — auctionWon covers patent lots since E9, so the headline called a patent "Section won at auction"; the row "Auctions won" keeps the total — cost if wrong: one unused field.
Task 20: Ruling: the bench, not a third bench, uses the new systems — makeRivalBenchState now has labs, care, courses, licences and 75 haulers, so every budget test (tick, save, snapshot, 480 h, draw calls) covers them — cost if wrong: numbers before and after E20 on that bench are not the same load.
Task 20: Ruling: the away page opens at its headline (focus without scroll) — a report longer than the sheet opened at its bottom on both e2e sizes, and M2b makes reports longer; e2e/away.spec.ts saw it fail first — cost if wrong: none.
Task 20: complete (commits 25769a4..8444a47, tests: .superpowers/sdd/2026-12-24-m2b-research-people-logistics/check.sh → exit 0 — check: all parts pass (log: task-20-tests.log))
Task 21: Ruling: the two new e2e tests run on the rival bench, where all five rivals now race for Telemedicine (S7) near its end — a whole node takes 160 game hours there, too slow for a browser test; without the player's click Tycho Deepworks wins, so the race is real — cost if wrong: the bench starts with 1,300 to 1,450 points on one node.
Task 21: note: 36 of 36 runs of the new or changed specs pass locally on both sizes in 1.5 min; budgets.spec 4 of 4; app smoke 4 of 4; bundle 271.9 KiB of 1536.
Task 21: note: bot on seed 42: equity 4.37x, 8 nodes, 1 patent, 2 rival patents, 50 hauls, 0 care strikes; seeds 7 and 1234 end at 5.30x and 5.58x, above the 3-5 target that only seed 42 checks.
Task 21: complete (commits 8444a47..2c5f320, tests: .superpowers/sdd/2026-12-24-m2b-research-people-logistics/check.sh → exit 0 — check: all parts pass (log: task-21-tests.log))
Final review: self-review (the session may not spawn agents unless the user asks; the reviewer is a fresh reader of E1-E19 and the author of E20-E21)
Final: fuzz probe (scratchpad, not in the repo): random commands of all companies, bankruptcies, reloads, time away on the small game and the rival bench; about 19,000 commands on six seeds, 138 reloads with equal hashes, 16 times away: invariants, land, courses, belts, roads, queues and views hold after the three fixes below
Final: fixed a cancelled share issue keeps the month's limit used — "a cancelled issue gives the room of its month back" RED→GREEN
Final: fixed (M2b) each load books a road from the home section again on the other sections, because an M2a upgrade step takes the home section's land for zero — "loads the cost of a road from home once, on the home section" RED→GREEN
Final: fixed (M2a) each load puts a bankrupt rival back on the share market; loads now also clean saves that already have it — "keeps a bankrupt rival off the share market" RED→GREEN
Final: suite after the three fixes: 833 unit + 63 timed = 896/896, tsc, eslint, prettier pass (check.sh)
Final: looked at the page (research, people, haulage, haul roads at three heights, road tool): nothing broken
Final: minor (deferred): the bot's money target (3 to 5 times) is checked on seed 42 only; seeds 7 and 1234 end at 5.30 and 5.58
Final: minor (deferred): the Haulage block says "You have no haulers yet." and does not say that a rover garage is needed first
Final: minor (deferred): RoadLayer.built keeps the ribbons of removed roads until the page reloads (a few kB each)
Final: Ruling: a fault found on a picture after the fix pass is fixed all the same — the news spoke of the player in the third person ("You's credit rating rose from BB to BBB."), and a player sees that at each change of rating — cost if wrong: none.
Final: fixed (M2a, and one line of M2b) six kinds of news speak to the player as "you" — "speaks to the player as "you"" RED→GREEN, suite 834 unit + 63 timed = 897/897
Final: minor (deferred): the result of a closed auction says "Won by You for ..."
Final: minor (deferred): a date in the research chart can break at its hyphens ("until 2093-", then "02-19")
Final: fixed (M2b, same ruling; found in a second read of all sentences) the nodes that lower recipe inputs made belts report "jammed. Its depot is full." while the depot had room — "goods that wait for room at a building are no jam" RED→GREEN, suite 835 unit + 63 timed = 898/898
