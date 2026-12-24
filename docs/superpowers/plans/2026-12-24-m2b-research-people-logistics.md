# M2b: Research, People and Logistics — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the desktop game its second economy layer: a 50-node research tree with patents and licences, clinics, recreation and training for six skills, haulers between sections, and tools to edit roads and belts. Rivals play by the same rules.

**Architecture:** Every number lives in one data table (`src/data/research.ts`, `src/data/buildings.ts`, `src/data/balance.ts`). A company's finished and licensed nodes combine into one `Modifiers` record, and each system reads that record at one hook point. New state is plain data in `GameState` (save version 4), changed only by commands and by three new systems: `training`, `haulage`, `research`. The page draws what the views send, as before.

**Tech Stack:** unchanged (TypeScript 6.0.3 strict, Vite 8.3.5, Preact 10.29.8 + Signals, three 0.186.1, GSAP 3.15.0, Vitest 4.1.12 + fast-check, Playwright 1.63.0, Electron 45.1.0). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-12-m2b-research-people-logistics-design.md` (called "the design" below), with §7 of `2026-11-12-d1-desktop-conversion-design.md` and the look of `2026-11-17-a1-art-redo-design.md`. Executors read all three.

**Repository and branch:** `/home/user/Planetary-Mining-Operations`, branch `claude/nifty-dijkstra-7lqsrc`, base `9318a29`. Every task ends with a commit and `git push -u origin claude/nifty-dijkstra-7lqsrc`.

## Context

M2a (five rivals, finance, auctions), D1 (desktop) and A1 (art) are complete on this branch and green on CI. The owner asked for the next milestone and waived questions, so the design counts as approved. Execution is native: one session implements every task, then one fresh reviewer reads the whole branch.

## Global Constraints

- Determinism: same seed + same commands → same state hash. `src/sim/**` and `src/shared/**` never use `Math.random` or `Date`. New rules draw no random numbers.
- Money in integer cents, goods in integer kg. `checkInvariants` stays `[]` after every step: the books balance to the cent and to the kg, cargo under way included.
- Every rule holds for rivals and the player alike. Only `offlineEfficiency` is the player's alone (production, and now labs).
- 1 tick = 1 game minute. Coarse steps (60 minutes) and fine ticks give the same rules; a rate may differ, a total may not drift by more than the tests allow.
- Save version 4. Saves of versions 1–3 load. A game saved and loaded goes on with the same hash as one that was not.
- Performance on the rival bench: median fine tick and slowest tick of a day within 10% of the base (`9318a29`: about 3 ms and 21 ms here; `tests/perf` budgets 4 ms and 100 ms hold on CI).
- Strict TypeScript, `noUncheckedIndexedAccess`, no `any`. Every error code has a sentence in `ERROR_COPY` and in the pinned table of `tests/data/copy.test.ts`.
- Copy: plain English, short sentences, "Click", never "tap"; game time only. Companion lines ≤ 220 characters. Codex bodies ≤ 80 words, `realWorld` ≤ 60. No emoji.
- Look: A1's tokens and `kit` paints only. A model is ≤ 1,200 triangles, ≤ 0.45 units wide, above ground, and names its building at town range.
- UI fits 1280×720 and 1920×1080 at 100%.
- No model names in commits, code or docs. No pull request.
- `npm run check` and `npm run bot` pass before every push. CI is the full e2e gate.

## Review Focus

1. **A section changes owner while haulers carry goods to, from or through it.** Goods and books must stay whole; the routes that touch it end; no hauler belongs to a stranger. Test in E10 (`losing a section returns haulers and cargo to the garage`).
2. **A node in a company's queue is patented by another, or a licence it stands on is lost.** The queue must move on by itself and the points must stay frozen, not vanish. Tests in E6 (`a rival's patent drops the node from the queue and freezes its points`) and E5 (`a node whose needs are gone leaves the queue`).
3. **A game saved in the middle of a course, a haul and a direct belt.** It must load and go on exactly like the unsaved game. Test in E13 (`a save in mid-haul, mid-course and mid-belt goes on with the same hash`).
4. **The player removes what is in use:** the road a building needs, the garage of a hauler on the way, the centre of a running course, the home of a trainee. Refuse or give everything back; never strand people or goods. Tests in E9, E10 and E12.
5. **Eight hours away in coarse steps** with labs, royalties and several haul legs an hour. No negative stock, no missed royalty that cash could pay, no lost cargo. Test in E10 (`coarse hours deliver what fine ticks deliver`) and E20.

---

## File map

| File | Change | Task |
|---|---|---|
| `src/data/research.ts` (new) | Branches, 50 nodes, 6 repeatables, costs, patent and licence numbers | E4 |
| `src/data/buildings.ts`, `src/data/balance.ts` | Six skills; six buildings; care, training, haul and road numbers; `scaledCost` | E2, E3, E8–E13 |
| `src/data/copy.ts`, `src/data/codex.ts`, `src/data/companions/*.ts` | Names, errors, news, alerts, Codex, Ox | each task, E19 |
| `src/sim/research/state.ts` (new) | `ResearchState`, `Patent`, `Licence`, `freshResearch` | E2 |
| `src/sim/research/modifiers.ts` (new) | `Modifiers`, `modifiersOf`, `modifiersAt`, `hasNode`, `isUnlocked` | E4 |
| `src/sim/research/research.ts` (new) | Points, active node, queue, repeatables, `researchSystem` | E5 |
| `src/sim/research/patents.ts` (new) | Patents, licences, royalties, expiry, bankrupt patents | E6 |
| `src/sim/research/view.ts` (new) | `ResearchView` for the page | E5, E6 |
| `src/sim/people/care.ts` (new) | Clinic and recreation cover | E8 |
| `src/sim/people/training.ts` (new) | Courses, queue, `trainingSystem` | E9 |
| `src/sim/haul/roads.ts`, `src/sim/haul/haulers.ts` (new) | Haul roads, haulers, routes, `haulageSystem` | E10 |
| `src/sim/build/roadTool.ts` (new), `src/sim/world/roads.ts` | Plan, build and remove roads | E12 |
| `src/sim/build/belts.ts` | Waypoints, direct belts, belt modifier | E4, E13 |
| `src/sim/build/{buffers,production,power,sections,construction}.ts` | Modifier hooks, locked types | E4, E5 |
| `src/sim/people/{jobs,migration,morale,needs,commute,store}.ts` | Six skills, levels, care, speed | E2, E4, E8 |
| `src/sim/{auctions,events,news,alerts,offline,views,state,engine,commands}.ts` | Patent lots, new events, views, commands | E2–E13 |
| `src/sim/finance/{books,credit,statements,shares}.ts` | Cargo in the books, company loan rate, minors | E1, E4, E10 |
| `src/sim/rivals/{ai,solvency,founding}.ts` | Rival research, care, training, haulage; bankruptcy | E5–E11 |
| `src/save/{migrations,serialize}.ts` | Version 4 | E2, E13 |
| `src/render/world/{models,lightLayer}.ts` | Six models, their lights | E3 |
| `src/render/world/{haulLayer,toolLayer}.ts` (new) | Haul roads, rovers, drones; tool preview | E17, E18 |
| `src/ui/tabs/ResearchTab.tsx` (new), `src/ui/shell/{tabs.ts,Shell.tsx}`, `src/ui/icons.tsx` | Research tab, key `R` | E15 |
| `src/ui/tabs/{BuildTab,PeopleTab}.tsx`, `src/ui/components/{Training,Haulage,BeltTools}.tsx` (new) | People, buildings, haulage | E16, E17, E18 |
| `src/client/mapTool.ts` (new), `src/render/renderer.ts`, `src/ui/shell/MapCanvas.tsx` | Road and belt tools on the map | E18 |
| `bot/strategy.ts`, `bot/bot.test.ts` | Research, care, haulage; M2b targets | E14 |
| `e2e/{research,training,haulage,tools}.spec.ts` (new) | The design's end-to-end list | E21 |
| `README.md`, specs, handover | Docs | E21 |

## Interfaces every task shares

- Commands go through `applyCommand(state, cmd, actor = PLAYER)`. Each new command starts with `activeCompany(state, actor)` → `NOT_FOUNDED`, an unknown id → `UNKNOWN_ID`, another company's thing → `NOT_OWNED`.
- Events raised by commands go to `state.pendingEvents`; systems push to `ctx.events`.
- `Of<E>` events carry `companyId`; `forPlayer` filters them.
- Tests use `createGame(seed, { rivals: false })` + `foundCompany`, `addTestCompany` (`tests/helpers/companies.ts`) and `checkInvariants`.
- Run one file: `npx vitest run <file>`. The whole gate: `npm run check`.

---

### Task 1 (E1): The ten minors from the M2a review

**Files:**
- Modify: `src/sim/finance/statements.ts`, `src/sim/finance/shares.ts`, `src/sim/views.ts`, `src/sim/story/story.ts`, `src/sim/contracts/contracts.ts`, `src/sim/rivals/solvency.ts`, `src/sim/auctions.ts`, `src/data/companies.ts`, `src/data/codex.ts`, `src/ui/tabs/codexFacts.ts`, `src/ui/components/AuctionPanel.tsx`
- Test: `tests/sim/finance/{statements,shares}.test.ts`, `tests/sim/{views,offline}.test.ts`, `tests/sim/story/*.test.ts`, `tests/sim/contracts/contracts.test.ts`, `tests/save/save.test.ts`, `tests/ui/codexFacts.test.ts`

**Interfaces:**
- Produces: `returnSection(state, sectionId, events: SimEvent[])` (emits `emigration` for the workers who leave). `AuctionView.myMinBidCents` is `null` while the player leads. `codexFacts(entryId)` answers for mechanics with numbers.

- [ ] **Step 1: Write the failing tests**
  - statements: `overdue debt is a liability of its own, not part of loans` — `credit.overdueCents = 500_00` → `sheet.loans` equals the principals, `sheet.liabilities - sheet.loans - sheet.credit === 500_00`, and `ratios().debtToEquity` still counts it.
  - views: `the leader sees no minimum bid` — the player's bid leads → `myMinBidCents === null`; after a rival's higher bid it is a number again.
  - shares: `a part-filled market issue counts only what sold` — an issue of 10% of the shares with buyers for half → `issuedThisMonth` equals the filled quantity.
  - story: `any second section ends ch1.expansion` — a player section other than the charter with `landCents = 0` → the beat completes.
  - contracts: `an offered tender follows its section` — move the plot's section to company 1 → `tenderTo === 1`; remove the section → the offer is gone.
  - save: `the version 2 save keeps its company, orders and contracts` — company name, reputation in both values, `co:0` cash equal to the old `player` balance, every order `companyId 0`, contracts' holder 0 or null.
  - offline: `a proxy wins a lot during a catch-up` (player proxy above the reserve, 5 game hours away → `auctionsWon === 1`), `people who leave an unsold seized section are departures`.
  - codexFacts: `mechanics show their numbers from the data` — `mech.auctions` gives the listing fee `LM 2,000`; `mech.loans` (the entry that names the A rating) gives the monthly rate for A from `loanRate('A')`; no Codex body holds `LM 2,000` or `2.7%`.
- [ ] **Step 2: Run them.** `npx vitest run tests/sim tests/save tests/ui/codexFacts.test.ts` — Expected: the new tests FAIL, the rest pass.
- [ ] **Step 3: Implement**
  - `loansOwed` counts principals only; `debtToEquity` uses `balance.liabilities`.
  - `clearListing`: an `issue` order closed with `filled < qty` gives `qty − filled` back to `issuedThisMonth`, not below 0.
  - `COMPLETE['ch1.expansion']` = a player section with `id !== charterSectionId`.
  - `contractsSystem`, hourly, before the board: each offered contract with a `tenderTo` reads `sectionOwner` of its plot's section again; `null` removes the offer.
  - `openLot(…)` and `returnSection` keep their order; the auction settle passes its events on.
  - The orphaned comment in `src/data/companies.ts` moves to `REPLACEMENT_NAMES`.
- [ ] **Step 4: Run them.** Expected: PASS. Then `npm run check` — Expected: exit 0.
- [ ] **Step 5: Commit** `fix: the ten minors the M2a review left`

Ledger notes: minor 3 (ticker crawl) is gone since D1/A1's shift log shows the three newest lines; minor 4 (save version) is settled by E2.

---

### Task 2 (E2): Save version 4, six skills and the new state

**Files:**
- Create: `tests/fixtures/saves/v3-rivals.json`, `src/sim/research/state.ts`
- Modify: `scripts/regen-save-fixture.run.ts`, `src/data/{buildings,balance,copy}.ts`, `src/ui/tokens.ts`, `src/sim/{state,companies,views}.ts`, `src/sim/people/{store,jobs,migration,needs,training}.ts`, `src/sim/haul/haulers.ts` (types only), `src/sim/build/{belts,founding}.ts`, `src/sim/rivals/founding.ts`, `src/save/{migrations,serialize}.ts`, `src/ui/tabs/PeopleTab.tsx`
- Test: `tests/save/save.test.ts`, `tests/sim/people/jobs.test.ts`, `tests/sim/people/migration.test.ts`, `tests/data/integrity.test.ts`

**Interfaces:**
- Produces:
  - `Skill = 'miner' | 'technician' | 'engineer' | 'scientist' | 'pilot' | 'crew'`; `SKILLS` in that order; codes 0–5; `perSkill<T>(make: (s: Skill) => T): Record<Skill, T>` in `src/data/buildings.ts`.
  - Daily wages: scientist 22,000, pilot 16,000, crew 11,000 cents. `START_WORKERS` 0 for the new three.
  - `NeedsMet` gains `medical` and `recreation` (1 in `ALL_MET`).
  - `src/sim/research/state.ts`: `ResearchState { done: NodeId[]; progress: Partial<Record<ResearchId, number>>; active: ResearchId | null; queue: ResearchId[]; points: number; patentPoints: number; repeats: Partial<Record<RepeatId, number>> }`, `Patent { nodeId; holder: CompanyId | null; grantedTick; expiresTick; expired: boolean }`, `Licence { nodeId; companyId; upfrontCents; royaltyCents; boughtTick }`, `freshResearch()`. `NodeId`, `RepeatId`, `ResearchId` are types in `src/data/research.ts` (template unions).
  - `Course { workerId; companyId; to: 'level' | Skill; centreId: number | null; hoursLeft: number; paid: boolean }`.
  - `HaulRoad { id; a; b; progress; workHours }` (`a < b`, section ids), `HaulRule = { kind: 'keep' | 'above'; kg }`, `HaulRoute { id; companyId; goodId; from; to; rule; movedKg }`, `HaulRun { from; to; hops: number[]; departTick; arriveTick; goodId: GoodId | null; kg }`, `Hauler { id; kind: 'rover' | 'drone'; garageId; routeId: number | null; at: number; run: HaulRun | null }`.
  - `Belt.waypoints?: Vec3[]`, `Belt.targetId?: number`.
  - `GameState` gains `patents`, `licences`, `training`, `haulRoads`, `haulRoutes`, `haulers` (all `[]`); `CompanyState.research`.
  - `SAVE_VERSION = 4`, `MIGRATIONS[3]`.

- [ ] **Step 1: Make the version 3 fixture with today's code** — extend `scripts/regen-save-fixture.run.ts` with `v3-rivals.json`: seed 42 beside rivals, 30 game hours fine with a mine, an ice drill and crew quarters built, a 3-month loan and a sell order. `npm run fixtures`; the v1 file must not change. Commit it alone: `test: a version 3 save from a game beside rivals`.
- [ ] **Step 2: Write the failing tests**

```ts
test('a version 3 save loads as version 4', () => {
  const r = fromSaveFile(v3);                         // ok
  expect(s.patents).toEqual([]); /* licences, training, haulRoads, haulRoutes, haulers too */
  for (const c of s.companies) {
    expect(c.research).toEqual(freshResearch());
    expect(Object.keys(c.wageLevel)).toEqual(SKILLS);
  }
  expect(s.sections.every((x) => x.needsMet.medical === 1 && x.needsMet.recreation === 1)).toBe(true);
  // workers keep skill and level; the game runs a day with no invariant broken
});
test('versions 1 and 2 still load', …);
test('six skills each have a wage, a name and a suit', …);  // integrity.test.ts
test('a scientist fills only a scientist slot', …);         // b.jobs = { scientist: 1 } on a warehouse
test('newcomers take the least filled skill with job slots; crew never arrives', …);
```
- [ ] **Step 3: Run them.** Expected: FAIL (`freshResearch` missing, three skills).
- [ ] **Step 4: Implement.** Replace every three-skill literal by `perSkill` (`jobs.ts` crews and `presentCrew`, `migration.ts`, `makeCompany`, `foundRival`, `views.ts`); `autoAssign` indexes `shift * 6 + code`, the snapshot tally `(job * 3 + shift) * 6 + skill`. `MIGRATIONS[3]` adds the empty state, the three wage levels at `standard`, and the two needs at 1. Suits: scientist, pilot and crew take kit paints that stay apart from the first three.
- [ ] **Step 5: Run them, then `npm run check` and `npm run bot`.** Expected: PASS; the bot's figures equal the ones before the task (no new draws).
- [ ] **Step 6: Commit** `feat(sim): six skills and the state research, training and haulage need (save v4)`

---

### Task 3 (E3): Six new buildings

**Files:**
- Modify: `src/data/{buildings,balance,copy,codex}.ts`, `src/render/world/{models,lightLayer}.ts`, `src/sim/rivals/ai.ts` (materials)
- Test: `tests/data/integrity.test.ts`, `tests/data/copy.test.ts`, `tests/render/models.test.ts`, `tests/sim/rivals/ai.test.ts`

**Interfaces:**
- Produces: `BuildingTypeId` gains `researchLab`, `patentLab`, `clinic`, `recreationCentre`, `trainingCentre`, `arcology`. In `balance.ts`: `LAB_RP_PER_HOUR: Partial<Record<BuildingTypeId, number>> = { researchLab: 3, patentLab: 4 }`; `CARE = { freeResidents: 60, medical: { building: 'clinic', serves: 120, morale: 8 }, recreation: { building: 'recreationCentre', serves: 160, morale: 6 } }`; `TRAINING = { seats: 6, maxLevel: 5, levelCents: 100_000, levelDays: 1, retrainCents: 250_000, retrainDays: 2 }`.

- [ ] **Step 1: Write the failing tests** — one table test with the design's numbers:

```ts
const NEW = {
  //                 LM      materials (t)                                        h  jobs                             kW    housing
  researchLab:      [25_000, { prefabStructures: 30, machinery: 2, electronics: 2 }, 6, { scientist: 3 }, -300, null],
  patentLab:        [40_000, { prefabStructures: 30, electronics: 4 }, 8, { scientist: 4 }, -400, null],
  clinic:           [10_000, { prefabStructures: 25, machinery: 1 }, 4, { technician: 2 }, -120, null],
  recreationCentre: [8_000, { prefabStructures: 30, glass: 10 }, 4, { technician: 2 }, -150, null],
  trainingCentre:   [15_000, { prefabStructures: 30, machinery: 2 }, 6, { technician: 2, engineer: 1 }, -150, null],
  arcology:         [60_000, { prefabStructures: 250, glass: 60, steel: 40 }, 14, {}, -500, { capacity: 320, quality: 30 }],
};
```
  plus: every building has role copy, a Codex entry and a model (29 keys); a rival still sells steel it makes above its reserve (steel is a material of the arcology alone).
- [ ] **Step 2: Run them.** Expected: FAIL (unknown types).
- [ ] **Step 3: Implement.** Models in the kit's voice, each with a silhouette of its own: research lab (two-floor hab, telescope dome, mast), patent lab (tall narrow block with a vault door and archive ribs), clinic (low cross plan, green band light), recreation centre (glazed hall with a running track ring), training centre (hall with a gantry and a half-built module outside), arcology (stepped terraces under a glass spine, the tallest home). Lights: labs and patent lab `work`, clinic and recreation `life`, training centre `work`, arcology `home`. `MATERIALS` in `ai.ts` leaves out what only the arcology uses.
- [ ] **Step 4: Run them, then `npm run check`.** Expected: PASS.
- [ ] **Step 5: Look at the models** in a build at town range (screenshot, both qualities). They read apart from the 19 others.
- [ ] **Step 6: Commit** `feat: labs, clinic, recreation centre, training centre and arcology`

---

### Task 4 (E4): Research data and modifiers at the hook points

**Files:**
- Create: `src/data/research.ts`, `src/sim/research/modifiers.ts`
- Modify: `src/data/balance.ts` (`scaledCost`), `src/sim/build/{buffers,production,power,sections,construction,belts}.ts`, `src/sim/people/{needs,morale,commute,jobs}.ts`, `src/sim/finance/credit.ts`, `src/sim/contracts/contracts.ts`, `src/sim/auctions.ts`, `src/sim/rivals/{ai,valuation}.ts`, `src/sim/views.ts`, `src/ui/tabs/BuildTab.tsx`, `src/ui/components/LoanForm.tsx`, `bot/strategy.ts`
- Test: `tests/data/research.test.ts`, `tests/sim/research/modifiers.test.ts`

**Interfaces:**
- Produces, in `src/data/research.ts`:
  - `Branch`, `BRANCHES`, `BRANCH_NAMES`; `NodeId`, `RepeatId = 'X+' | 'P+' | 'L+' | 'S+' | 'F+' | 'E+'`, `ResearchId`.
  - `Effect = { kind: 'extraction' | 'processing' | 'powerUse'; factor: number; types?: BuildingTypeId[] } | { kind: 'inputs' | 'belts' | 'haulers' | 'speed' | 'build' | 'storage' | 'needs' | 'coverage' | 'training' | 'credit' | 'contracts' | 'lotFee' | 'research'; factor: number } | { kind: 'morale' | 'loanRate' | 'bidWeight'; add: number } | { kind: 'unlock'; what: Unlock }`, `Unlock = 'patentLab' | 'arcology' | 'haulerDrone'`.
  - `NodeDef { id; name; branch; tier: 1 | 2 | 3 | 4 | 5; needs: NodeId[]; effects: Effect[]; patentable: boolean }`, `NODES: Record<NodeId, NodeDef>`, `NODE_IDS` (table order), `TIER_RP = { 1: 300, 2: 700, 3: 1500, 4: 3000, 5: 6000 }`, `REPEATS: Record<RepeatId, { branch: Branch; name: string; effects: Effect[] }>`, `repeatRp(level) = Math.round(6000 * 1.4 ** (level - 1))`, `isRepeat(id): id is RepeatId`.
  - `RESEARCH = { queueMax: 5, patentDays: 720, licenceCentsPerRp: 3000, royaltyShare: 0.1, centsPerLicenceRp: 20_000, lotReserveFactor: 2, minLoanRate: 0.005 }`.
  - `UNLOCKED_BY: Partial<Record<BuildingTypeId | 'haulerDrone', NodeId>> = { patentLab: 'F1', arcology: 'S5', haulerDrone: 'L5' }`.
- Produces, in `modifiers.ts`: `Modifiers { output: Record<BuildingTypeId, number>; powerUse: Record<BuildingTypeId, number>; inputs; belts; haulers; speed; build; storage; needs; coverage; training; credit; contracts; lotFee; research; morale; loanRate; bidWeight: number }`, `modifiersOf(state, co)`, `modifiersAt(state, sectionId)` (neutral for a section nobody owns), `NEUTRAL`, `hasNode(state, co, id)` (done, or licensed), `isUnlocked(state, co, what)`.
- Produces elsewhere: `scaledCost(cost, k)`; `loanRateFor(state, co): number | null`; `FinanceView.loanRate`; `UiSnapshot.buildFactor`.
- The cache: a `WeakMap<ResearchState, …>` entry holds `done.length`, the `repeats` object and the `licences` array it was made from; those two are replaced, never changed in place, so a stale entry shows itself.

- [ ] **Step 1: Write the failing data test** — 50 nodes (10, 10, 9, 9, 7, 5); Σ `TIER_RP` = 83,700; the 16 patentable ids `X4 X6 X8 X10 P4 P5 P7 P10 L5 L6 L8 S4 S7 F5 F7 E5`; every need exists, is in the same branch and no higher tier; no cycles; the design's effect of a dozen nodes spelled out (X1, X9, P1, P4, P5, L8, S2, S5, F3, F5, E1, E5); `repeatRp(1) === 6000`, `repeatRp(3) === 11760`.
- [ ] **Step 2: Write the failing hook tests**, one per kind, each comparing a company with the node to one without:

```ts
// done.push('X1') → the mine's nominalOutputTph ×1.05, the scoop's unchanged
// 'P3' → smelter output ×1.10 while its inputs per hour stay the same (more from the same ore)
// 'P5' → inputs ×0.95, output unchanged; inputTargetsKg follows
// 'P1' → smelter demand ×0.9 in sectionPower; 'L1' → belt batch ×1.15; 'L4' → storage cap ×1.2
// 'E4' → build() charges 0.8 of cents and materials (rounded per good) and workHours ×0.8; upgrades too
// 'S1' → target morale +3; 'S4' → a day's air, water and food ×0.9; 'L2' → bus speed and commuteMin ×1.1 / ÷1.1
// 'F2' → credit limit ×1.2; 'F3'+'F5' → loan rate −0.0075, never under 0.005; 'F4' → contract cash ×1.05
// 'E2'+'E5' → bid score amount × (1 + rep/200 + 0.08); 'E1' → listing fee LM 1,000
// a licence counts like a done node; losing it takes the effect away at once
// repeats { 'X+': 2 } → every extractor ×1.02²
```
- [ ] **Step 3: Run them.** Expected: FAIL (modules missing).
- [ ] **Step 4: Implement.** `inputTargetsKg(state, b)` and `stepLane` take the state. In `produce`, input need = recipe input × `levelOutput` × `inputs`, output = nominal (with `output`). `minBidCents` divides by the full weight. `loanRate(rating)` stays for the table; commands and the UI use `loanRateFor`. The AI and the bot price builds with `scaledCost`.
- [ ] **Step 5: Run them, `npm run check`, `npm run bot`.** Expected: PASS; the bot's figures unchanged (nobody researches yet).
- [ ] **Step 6: Perf** `scripts` probe of the ledger on the rival bench. Expected: within 10% of the base.
- [ ] **Step 7: Commit** `feat(sim): the research table and a company's modifiers`

---

### Task 5 (E5): Labs, research points and the queue

**Files:**
- Create: `src/sim/research/research.ts`, `src/sim/research/view.ts`
- Modify: `src/sim/{engine,commands,events,views,alerts}.ts`, `src/sim/build/construction.ts`, `src/data/copy.ts`
- Test: `tests/sim/research/research.test.ts`

**Interfaces:**
- Consumes: E4's data and modifiers.
- Produces:
  - Commands `{ t: 'research'; nodeId: ResearchId }`, `{ t: 'queueResearch'; nodeId: ResearchId }`, `{ t: 'unqueueResearch'; nodeId: ResearchId }` (also stops the active node; its points stay).
  - Errors `NEEDS_RESEARCH`, `ALREADY_DONE`, `PATENTED`, `QUEUE_FULL`.
  - Events `Of<{ t: 'nodeDone'; nodeId: ResearchId }>`, `Of<{ t: 'labsIdle' }>` (once, when points first pile up with nothing active); both are the player's alerts.
  - `researchCost(state, co, id): number`; `rpPerHour(state, co): { plain: number; patent: number }`; `addPoints(state, co, plain, patent, events)`; `settleQueue(state, co)`; `finishNode(state, co, id, events)`; `researchSystem` after `production`.
  - `nodeStatus(state, co, id): 'done' | 'licensed' | 'active' | 'queued' | 'available' | 'locked' | 'patented'`; `researchView(state, co): ResearchView`; `UiSnapshot.research: ResearchView | null`.

- [ ] **Step 1: Write the failing tests**

```ts
test('a full level-1 research lab makes 72 points a day', …);     // morale 50, short commutes: 72 ± 2, fine and coarse
test('points fill the active node, then the queue, then wait', …); // 300-point X1 active, X2 queued, 700 points in → both done, 100 kept
test('kept points go to the next node at once', …);
test('patent-lab points count double toward a patentable node and once elsewhere', …);
test('a node opens when its needs are done or licensed', …);       // X4 NEEDS_RESEARCH before X1
test('the queue takes nodes whose needs stand ahead of them, five at most', …); // 6th → QUEUE_FULL
test('research now puts the old node at the front of the queue with its points', …);
test('a node whose needs are gone leaves the queue', …);           // licence lost under X6: X6 drops, its points stay
test('F1 opens the patent lab, S5 the arcology', …);               // build → NEEDS_RESEARCH before
test('a finished branch opens its repeatable: 6,000 points, then 8,400', …); // effect ×1.02 a level, never patented
test('labs run at half speed while the player is away', …);
test('two runs of the same commands give the same hash', …);
```
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Hourly at `tick % 60 === 0`, companies in id order: a lab gives `LAB_RP_PER_HOUR × staffing × workforceProductivity × levelOutput × section power factor × research`, nothing while under construction, upgrade or strike; × `offlineEfficiency` for the player. Spending on a patentable node takes patent points first, elsewhere plain points first. Finishing runs `settleQueue` for everyone.
- [ ] **Step 4: Run them, then `npm run check`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): labs make research points and work through a queue`

---

### Task 6 (E6): Patents, licences and patent lots

**Files:**
- Create: `src/sim/research/patents.ts`
- Modify: `src/sim/{auctions,commands,events,news,alerts,offline,views,engine}.ts`, `src/sim/research/{research,view}.ts`, `src/sim/rivals/{solvency,ai,founding}.ts`, `src/data/copy.ts`, `src/ui/components/AuctionPanel.tsx`, `src/ui/tabs/BuildTab.tsx`, `src/ui/shell/ContextPanel.tsx`, `bot/strategy.ts`
- Test: `tests/sim/research/patents.test.ts`, `tests/sim/auctions.test.ts`

**Interfaces:**
- Produces:
  - `patentOn(state, nodeId): Patent | undefined` (live only); `licenceTerms(nodeId): { upfrontCents; royaltyCents }`; `{ t: 'buyLicence'; nodeId: NodeId }`; error `NO_LICENCE`; `grantPatent`, `payRoyalties`, `expirePatents`, `endResearch(state, co, events)` (bankruptcy), `settlePatentLot(state, lot, winner | null, events)`.
  - `Lot` gains `{ kind: 'patent'; nodeId: NodeId; fromCompanyId: CompanyId }`; `lotSection(lot): number | null`; auction events carry `sectionId: number | null` and `nodeId?: NodeId`.
  - Events: `Of<{ t: 'patentGranted'; nodeId }>`, `Of<{ t: 'licenceBought'; nodeId; holder; cents }>`, `Of<{ t: 'licenceLost'; nodeId }>`, `{ t: 'patentExpired'; nodeId }`, `Of<{ t: 'patentSold'; nodeId; cents }>`: all five are news; `licenceLost` is an alert too.
  - `ResearchView` gains `patentsHeld`, `licencesPaidCents`, `licenceIncomeCents` (a month), and per node `patent`, `open`, `licence`.

- [ ] **Step 1: Write the failing tests**

```ts
test('the first to finish a patentable node holds it for 720 days', …);
test("a rival's patent drops the node from the queue and freezes its points", …); // progress kept, next node active
test('a licence costs 3,000 cents a point and a tenth of it each month', …);      // X4: LM 21,000 and LM 2,100
test('the holder earns the cash and a point for each LM 200', …);                 // 105 points for X4
test('a licence works at once, without its needs', …);
test('no licence on an open, own, held or auctioned node', …);                    // NO_LICENCE
test('a missed royalty ends the licence and leaves no debt', …);                  // booksBalanced, overdueCents 0
test('royalties fall due before the month closes', …);                            // fees in the closed month
test('at expiry the node opens, licensees keep it and frozen points count again', …);
test("a bankrupt holder's patents go to auction at twice the licence fee", …);
test('the winner takes the patent, its term and its licences', …);
test('an unsold patent expires at once', …);
test('nobody patents a repeatable or an expired node again', …);
```
  In `auctions.test.ts`: `a patent lot takes bids beside section lots` (proxies, soft close, the section readers skip it).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Royalties run in the hourly research step at 00:00 on day 1, before `close`, through `payDue`. While a lot runs the patent has no holder and no royalty falls due. The winner of a lot also gets the node, and its own licence on it ends. Every reader of `a.lot.sectionId` goes through `lotSection` (world view, AI, bot, charter choice, seizure, BuildTab, AuctionPanel).
- [ ] **Step 4: Run them, `npm run check`, `npm run bot`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): patents, licences and patent lots`

---

### Task 7 (E7): Rivals research, race and license

**Files:**
- Modify: `src/data/companies.ts` (weights), `src/sim/rivals/ai.ts`
- Create: `src/sim/rivals/research.ts`
- Test: `tests/sim/rivals/research.test.ts`

**Interfaces:**
- Produces: `ArchetypeWeights.research: Record<Branch, number>` (the design's §2.7 table); option sources `labs`, `researchPick`, `licences` in `src/sim/rivals/research.ts`, registered in `OPTION_SOURCES`; `licenceGainCents(v, nodeId): number` (LM a month from extraction, processing, inputs, needs, loan rate; other kinds count 0).

- [ ] **Step 1: Write the failing tests** — `each archetype picks by branch weight, half as much again for a free patent, over cost`; `ties go to the lower node`; `a rival with two working sections builds a lab, and a patent lab after F1`; `a rival buys a licence that earns 1.5 times its royalty and leaves three days of wages`; `it leaves a licence that does not pay`; `sixty days on seed 42 bring rivals patents` (coarse, no player commands: ≥ 2 patents held by rivals).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** A working section has a finished building that extracts or refines. Picking costs nothing and ranks with policy changes; a lab ranks above builds once the rule holds, keeps three days of wages, and counts its scientists like any crew.
- [ ] **Step 4: Run them, `npm run check`, `npm run bot`.** Expected: PASS (bot targets of M2a still hold; tune in E14 if equity drifts).
- [ ] **Step 5: Commit** `feat(sim): rivals run labs, race for patents and buy licences`

---

### Task 8 (E8): Clinics, recreation and skill levels

**Files:**
- Create: `src/sim/people/care.ts`
- Modify: `src/sim/people/{needs,morale,jobs}.ts`, `src/sim/events.ts`, `src/sim/story/{story,beats}.ts`, `src/data/companions/*.ts`, `src/sim/rivals/ai.ts`
- Test: `tests/sim/people/care.test.ts`, `tests/sim/people/jobs.test.ts`

**Interfaces:**
- Produces: `careMet(state, sectionId, residents): { medical: number; recreation: number }`; event `Of<{ t: 'careShort'; sectionId; need: 'medical' | 'recreation' }>` once a game day per section and need at most; beat `ev.careShort` with a one-day rest; `LEVEL_PRODUCTIVITY = 0.1` in `balance.ts`; rival source `care`.

- [ ] **Step 1: Write the failing tests** — `sixty people need no clinic`; `a level-1 clinic with both technicians serves 120, half staffed 60`; `S2 widens the cover by a fifth`; `residents without cover lose 8 and 6 points of target morale` (61 residents, none served → target −14); `half cover loses half`; `a short section is mentioned once a day, never as an alert`; `a crew of level 3 works 20% faster; a mixed crew by its mean`; `a rival builds a clinic when more than 60 people live in a section`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** in `needsSystem`: one pass over the buildings per step collects cover per section. The day's mention comes at 08:00.
- [ ] **Step 4: Run them, `npm run check`, `npm run bot`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): clinics, recreation and skill levels`

---

### Task 9 (E9): The training centre

**Files:**
- Modify: `src/sim/people/training.ts`, `src/sim/{engine,commands,events,views,companies}.ts`, `src/sim/people/jobs.ts`, `src/sim/build/construction.ts`, `src/sim/rivals/{ai,solvency}.ts`, `src/data/copy.ts`
- Test: `tests/sim/people/training.test.ts`

**Interfaces:**
- Produces:
  - Commands `{ t: 'train'; workerIds: number[]; to: 'level' | Skill }`, `{ t: 'retrain'; from: Skill; to: Skill; count: number }`, `{ t: 'cancelTraining'; workerId: number }`.
  - Errors `IN_TRAINING`, `NO_TRAINING_CENTRE`, `MAX_SKILL`.
  - `courseTerms(state, co, level, to): { cents; hours }`; `trainingSeats(b)`; `trainingSystem` before `jobs`; event `Of<{ t: 'trained'; workerId; skill; level }>`.
  - `PeopleRow.course: { to: 'level' | Skill; hoursLeft: number; waiting: boolean } | null`; `UiSnapshot.training: { seats: number; taken: number; waiting: number }`.

- [ ] **Step 1: Write the failing tests**

```ts
test('a level costs LM 1,000 and a day for each level already held', …);   // 3 → 4: LM 3,000, 72 h
test('retraining costs LM 2,500, two days and one level, never under 1', …);
test('S3 and S6 cut the fee and the time', …);                            // ×0.75 ×0.7
test('a trainee leaves its job, keeps its home and wage and rides no bus', …);
test('the seventh trainee waits at work until a seat is free', …);        // fee only at the start
test('the bulk course takes idle hands first, then the lowest level', …);
test('a course stops while its centre has no crew or power', …);
test('a demolished centre sends its trainees back to the queue with their hours', …);
test('a worker who loses the home and leaves takes the course along', …);  // entry gone, no invariant broken
test('assigning a trainee is refused; cancelling frees it without the fee', …);
test('level 5 is the top', …);                                            // MAX_SKILL
test('coarse hours teach as fine ticks do', …);
test('rivals train their lowest scientists with spare cash', …);
```
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Progress a step = `dt / 60 × staffing(centre) × power factor`. A trainee has `job −1, locked 1, present 0`; at the end `locked 0` and `jobsDirty`. A course waits while cash is short.
- [ ] **Step 4: Run them, then `npm run check`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): the training centre raises levels and retrains`

---

### Task 10 (E10): Haul roads, haulers and routes

**Files:**
- Create: `src/sim/haul/roads.ts`; fill `src/sim/haul/haulers.ts`
- Modify: `src/sim/{engine,commands,events,views,invariants}.ts`, `src/sim/finance/books.ts`, `src/sim/people/jobs.ts`, `src/sim/build/{power,construction}.ts`, `src/sim/rivals/solvency.ts`, `src/data/{balance,copy}.ts`
- Test: `tests/sim/haul/haulers.test.ts`, `tests/sim/haul/roads.test.ts`

**Interfaces:**
- Produces:
  - `HAUL = { roadCentsPerUnit: 30_000, roadConcreteKgPerUnit: 1000, roadUnitsPerHour: 5, dwellMinutes: 5, minLoadShare: 0.25, perGarage: 2, rover: { cents: 400_000, materials: { machinery: 2 }, kg: 20_000, speed: 1, kw: 0 }, drone: { cents: 900_000, materials: { machinery: 1, electronics: 1 }, kg: 3_000, speed: 4, kw: 30 } }`.
  - Commands `{ t: 'buildHaulRoad'; from; to }`, `{ t: 'buyHauler'; garageId; kind }`, `{ t: 'scrapHauler'; haulerId }`, `{ t: 'setRoute'; routeId: number | null; goodId; from; to; rule }`, `{ t: 'deleteRoute'; routeId }`, `{ t: 'assignHauler'; haulerId; routeId: number | null }`.
  - Errors `NOT_ADJACENT`, `ROAD_EXISTS`, `GARAGE_FULL`, `INVALID_ROUTE`.
  - `haulPoints(state, a, b): { points; length }` (great circle, a point every 0.5 units); `haulPath(state, co, from, to, kind): { hops: number[]; length: number } | null`; `haulerLimit(level)`; `routeIssue(state, route): 'NO_HAULER' | 'NO_ROAD' | 'NO_PILOT' | 'NOTHING_TO_MOVE' | null`; `recallHaulers(state, sectionId)`; `haulageSystem` after `belts`.
  - Events `Of<{ t: 'haulRoadDone'; roadId }>`, `Of<{ t: 'haulDelivered'; routeId; goodId; kg }>`.
  - `UiSnapshot.haulage: { roads; haulers; routes; offers }`, `WorldView.haulRoads: { id; a; b; points; built: boolean }[]`, `MotionView.hauls: { id; kind; hops: number[]; departTick; arriveTick; goodId; kg }[]`.

- [ ] **Step 1: Write the failing tests** (two adjacent sections of one company, `takeSection` helper)

```ts
test('a haul road joins hubs of neighbours: LM 300 and a tonne of concrete a unit, an hour for five', …);
test('no road to a stranger, a far section or a second time', …);
test('a garage keeps two haulers, one more a level, and hires a pilot a shift for each', …);
test('a drone waits for L5 and draws 30 kW', …);
test('"keep" fills the target to its line, "above" empties the source to its line', …);
test('a rover carries 20 t at bus speed and comes back', …);          // arriveTick − departTick = 5 + ceil(length / 0.3)
test('L3 loads a quarter more; L2 drives a tenth faster', …);
test('without a pilot on shift a hauler waits and the route says why', …);
test('a rover crosses two haul roads when that is the way', …);
test('a load lands even in a full depot', …);
test('cargo under way stays on the books', …);                         // booksBalanced each minute
test('losing a section returns haulers and cargo to the garage', …);   // the lost end, a middle hop, and the garage's own section
test('a demolished garage puts the cargo in its depot and refunds a quarter', …);
test('coarse hours deliver what fine ticks deliver', …);               // 5 days, ≤ 1 load apart
```
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** One function moves one hauler at one minute; a coarse step runs its sixty minutes over the haulers in id order. A run starts with the dwell. An idle hauler stands at its route's source; a new route brings it there empty. Haul roads book as land of the section that ordered them; haulers as part of their garage. `slotsPerShift` adds one pilot per hauler to a garage, unscaled.
- [ ] **Step 4: Run them, `npm run check`, perf probe.** Expected: PASS, within 10%.
- [ ] **Step 5: Commit** `feat(sim): haul roads, hauler rovers and drones, routes`

---

### Task 11 (E11): Rival haulage

**Files:** Create `src/sim/rivals/haulage.ts`; modify `src/sim/rivals/ai.ts`; test `tests/sim/rivals/haulage.test.ts`

**Interfaces:** Produces option source `haulage`.

- [ ] **Step 1: Write the failing tests** — `a rival with ore in one section and its smelter next door builds the road, buys a rover and routes the ore` (the four commands over a few decisions); `it stops at two haulers a route`; `after L5 it buys a drone when no road is up`; `it does not haul what the refinery's own section makes`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement** — one action a decision: garage, road, hauler, route, assignment, in that order; rule `keep` two days of the refinery's input. **Step 4: Run, `npm run check`, `npm run bot`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): rivals haul raw goods between their sections`

---

### Task 12 (E12): Road editing

**Files:**
- Create: `src/sim/build/roadTool.ts`
- Modify: `src/sim/world/roads.ts`, `src/sim/{commands,engine,views}.ts`, `src/worker/{protocol,simHost}.ts`, `src/client/simClient.ts`, `src/data/{balance,copy}.ts`
- Test: `tests/sim/build/roadTool.test.ts`, `tests/worker/simHost.test.ts`

**Interfaces:**
- Produces:
  - `ROAD_CENTS_PER_CELL = 7_500`.
  - `planRoad(state, sectionId, from: Vec3, to: Vec3, actor): { points: Vec3[]; cells: number; cents: number } | CommandError`; command `{ t: 'buildRoad'; sectionId; from: Vec3; to: Vec3 }`; command `{ t: 'removeRoad'; sectionId; at: Vec3 }`; `stretchAt(state, sectionId, at): { points: Vec3[] } | null` for the preview.
  - Errors `OUTSIDE_SECTION`, `ROAD_IN_USE`, `NO_ROAD_HERE`; `NO_ROAD_ACCESS` when the new road would not join the network; `ROAD_EXISTS` when the plan adds no cell.
  - Worker query `{ t: 'planRoad'; id; sectionId; from; to }` → `{ t: 'roadPlan'; id; plan | null; error? }`; `SimClient.planRoad(...)`.
  - `routeCells(g, from: number, isGoal: (cell) => boolean): number[] | null` in `roads.ts`, shared with `connectToNetwork`.

- [ ] **Step 1: Write the failing tests** — `a road costs LM 75 a new cell and books as land`; `old cells are free`; `a road that joins nothing is refused`; `a point outside the section is refused` (and non-finite numbers); `buses take a new short cut` (plotRoute shorter, commute recomputed); `removing a stretch between junctions leaves the rest` (polylines split with new ids, cells gone); `a stretch a building needs stays` (`ROAD_IN_USE`, state unchanged); `another company's roads are not mine`; `a save after edits loads with the same roads and hash`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** An edit puts a new `roadNet` object in the section (the route caches key on it) and sets `jobsDirty`. A stretch runs between junctions: the hub, plot cells of buildings, line ends and cells two lines share. The removal is tried on a copy; every building's plot must still reach the hub.
- [ ] **Step 4: Run, `npm run check`.** Expected: PASS. **Step 5: Commit** `feat(sim): plan, build and remove roads`

---

### Task 13 (E13): Belt re-routing and direct belts

**Files:**
- Modify: `src/sim/build/belts.ts`, `src/sim/{commands,engine,views}.ts`, `src/save/serialize.ts`, `src/render/world/beltLayer.ts` (cache key), `src/sim/build/construction.ts`, `src/data/{balance,copy}.ts`
- Test: `tests/sim/build/belts.test.ts`, `tests/save/save.test.ts`

**Interfaces:**
- Produces: `DIRECT_BELT = { cents: 200_000, steelKgPerUnit: 200 }` (LM 2,000 + 1 t per 5 units), `MAX_WAYPOINTS = 4`; commands `{ t: 'rerouteBelt'; beltId; waypoints: Vec3[] }`, `{ t: 'buildDirectBelt'; buildingId; targetId }`, `{ t: 'removeDirectBelt'; beltId }`; error `NO_BELT_MATCH` (the target takes nothing the source makes, or the belt exists); `beltPath(state, belt): { points; length }` over plot → waypoints → hub or target; `directTargets(state, b): number[]`; `UiSnapshot.buildings[].belts: { id; targetId: number | null; waypoints: number }[]` and `.beltTargets: number[]`.

- [ ] **Step 1: Write the failing tests** — `a re-routed belt passes its waypoints in order and takes the time of its new length`; `goods on the belt keep their arrival time`; `a waypoint outside the section, a fifth one or a broken number is refused`; `no waypoints: the straight line again`; `a direct belt feeds the target first and the depot gets the rest`; `target stock, its depot belt and its direct belt together never pass two hours of input`; `L1 widens both`; `it costs LM 2,000 and a tonne of steel for five units and books on the source`; `removing it, either building or the recipe puts its goods in the depot`; `a save in mid-haul, mid-course and mid-belt goes on with the same hash`; the fast-check conservation property gains direct belts and random re-routes.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Direct belts step before depot belts of the same source. Saves keep `waypoints` and `targetId`; lines are rebuilt on load. `beltLayer` keys its shapes by id and length.
- [ ] **Step 4: Run, `npm run check`.** Expected: PASS. **Step 5: Commit** `feat(sim): re-route belts and link buildings directly`

---

### Task 14 (E14): The bot plays M2b; balance

**Files:** `bot/strategy.ts`, `bot/bot.test.ts`, numbers in `src/data/**` where the targets ask for it

**Interfaces:** `BotResult` gains `nodesDone`, `patentsWon`, `rivalPatents`, `haulsDelivered`, `careStrikes` (strikes in a section whose medical or recreation need was under 1 when they began and whose morale target would have stood above the strike line with it met).

- [ ] **Step 1: Write the failing targets** for 1,440 hours on seed 42: equity 3–5×; `nodesDone` 6–10; `patentsWon ≥ 1`; `rivalPatents ≥ 2`; `haulsDelivered ≥ 1`; `careStrikes === 0`; all M2a targets as they are.
- [ ] **Step 2: Run `npm run bot`.** Expected: FAIL on nodes, patents, hauls.
- [ ] **Step 3: Teach the bot** — a research lab once its first refinery stands, F1 or the cheapest path to a patentable T2 node first, then by cost; clinic and recreation centre above 60 residents; a haul road, garage hauler and an ore route between its first two adjacent sections.
- [ ] **Step 4: Tune numbers only if a target cannot be met by play;** each change is a `Ruling:` line and a line in the design's spec log. Also run seeds 7 and 1234 and record their figures.
- [ ] **Step 5: `npm run bot`, `npm run check`.** Expected: PASS. **Step 6: Commit** `feat(bot): research, care and haulage; M2b targets`

---

### Task 15 (E15): The Research tab

**Files:**
- Create: `src/ui/tabs/ResearchTab.tsx`, `src/ui/tabs/researchText.ts`
- Modify: `src/ui/shell/{tabs.ts,Shell.tsx}`, `src/ui/icons.tsx`, `src/ui/global.css`, `src/data/copy.ts`
- Test: `tests/ui/researchText.test.ts`, `e2e/research.spec.ts`

**Interfaces:**
- Consumes: `UiSnapshot.research`, `useCommand`, `formatMoney`, `formatNumber`, `formatGameDuration`.
- Produces: `TabId 'research'`, key `r`, icon `research`; `effectText(effects: Effect[]): string` ("Mine output +5%", "Opens the patent lab"); `stateText(node, companies)`; test ids `research-tab`, `node-<id>`.

- [ ] **Step 1: Write the failing tests** — `effectText` for each effect kind and scope, no two nodes share a name, all text ≤ 60 characters; `R opens Research` in the shell's key table test.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The panel is wide for this tab: six columns side by side at both viewports, each column scrolls as one with the header fixed. Header: RP an hour (patent-lab points apart), the active node with its bar and time left at today's rate, patents held, royalties paid and earned a month, points kept. The queue is a row of chips with remove buttons. A card has the name, effect, cost or progress, needs, state in words (never colour alone) and its actions: "Research now", "Queue", "License for LM …, then LM … a month". Tier order down the column; a line joins a node to its need. Repeatables close each column.
- [ ] **Step 4: e2e** `research and queue a node` (both viewports): build a lab in the demo scene, open with `R`, start X1, queue X4, see progress grow; the panel fits without a page scroll.
- [ ] **Step 5: Look** at both viewports (screenshots), keyboard focus order, reduced motion.
- [ ] **Step 6: `npm run check`; the spec on both projects.** Expected: PASS. **Commit** `feat(ui): the Research tab`

---

### Task 16 (E16): People and Build tabs

**Files:**
- Create: `src/ui/components/Training.tsx`
- Modify: `src/ui/tabs/{PeopleTab,BuildTab}.tsx`, `src/ui/shell/ContextPanel.tsx`, `src/ui/global.css`
- Test: `tests/ui/workplaces.test.ts`, `e2e/training.spec.ts`

- [ ] **Step 1: Write the failing test** `train a worker` (e2e, both viewports): a training centre in the demo scene; filter engineers; select two rows; Train → "Raise a level"; the queue shows two; time passes; the level column shows 2. And `locked buildings say which research opens them`.
- [ ] **Step 2: Implement.** People: six skills in filters and wages, level column, a checkbox per row, Train menu (raise a level, or each other skill, with fee and days), bulk form "Retrain [n] [skill] to [skill]", the queue with cancel. Build: locked types show "Research Intellectual property office first." and no build button; labs show RP an hour; clinic and centre show people served; training centre shows seats; purpose lines for the six types.
- [ ] **Step 3: `npm run check`; the spec on both projects.** Expected: PASS. **Commit** `feat(ui): training, six skills and the new buildings' panels`

---

### Task 17 (E17): Haulage in the Build tab and on the map

**Files:**
- Create: `src/ui/components/Haulage.tsx`, `src/render/world/haulLayer.ts`
- Modify: `src/ui/tabs/BuildTab.tsx`, `src/ui/shell/{ContextPanel,SceneMarks}.tsx`, `src/render/{renderer.ts,world/models.ts,world/lod.ts}`, `src/client/testApi.ts`
- Test: `tests/render/hauls.test.ts`, `e2e/haulage.spec.ts`

**Interfaces:** Produces `haulPose(haul, roads, hubs, time): { dir: Vec3; heading: Vec3; lift: number } | null` (pure; eased with `industrialEase`; a drone rises over the arc's middle third); `MapPick.kind 'hauler'`; models `haulerRoverGeometry()`, `haulerDroneGeometry()`.

- [ ] **Step 1: Write the failing tests** — `haulPose stands still for the dwell, starts and stops with ease, ends at the target hub`; `a drone flies above the ground and lands`; both models keep the kit's rules. e2e `build a haul road and run a route`: two sections, road, rover, route ilmenite; the route list shows tonnes moved; the hauler shows on the map.
- [ ] **Step 2: Implement.** "Haulage" section: roads that can be built (cost, time), routes with their issue in words, a route form (good, from, to, rule, tonnes), haulers per route with + and −. The garage panel buys and scraps haulers. The map: haul roads as a wider ribbon with lamp posts, under construction as a dashed line; rovers and drones instanced; both visible to region range.
- [ ] **Step 3: `npm run check`; the spec on both projects; frame cost probe within 5%.** Expected: PASS. **Commit** `feat: haulage on the map and in the Build tab`

---

### Task 18 (E18): Road and belt tools on the map

**Files:**
- Create: `src/client/mapTool.ts`, `src/render/world/toolLayer.ts`, `src/ui/components/BeltTools.tsx`, `src/ui/shell/ToolBar.tsx`
- Modify: `src/render/renderer.ts`, `src/ui/shell/{MapCanvas,Shell,ContextPanel}.tsx`, `src/ui/tabs/BuildTab.tsx`
- Test: `tests/client/mapTool.test.ts`, `e2e/tools.spec.ts`

**Interfaces:** Produces `MapTool = { kind: 'road'; sectionId; from: Vec3 | null; plan: RoadPlan | null; error } | { kind: 'reroute'; beltId; sectionId; waypoints: Vec3[] }`; `mapTool` signal; `toolClick(tool, dir)`, `toolBack(tool)` (pure reducers); renderer `ground(x, y): Vec3 | null`, `setTool(preview | null)`.

- [ ] **Step 1: Write the failing tests** — reducers: first click sets the start, second asks for a plan, a click on a road with no start selects the stretch to remove, right-click steps back then leaves, Escape leaves, the fifth waypoint is ignored. e2e `edit a road` and `re-route a belt and add a direct belt`.
- [ ] **Step 2: Implement.** The section panel has "Edit roads", a building with a belt has "Re-route belt" and "Belt to…" (a list of the buildings it can feed). While a tool runs, a bar over the map names it, says the next step, shows the cost and has Build, Remove and Done; the map's clicks go to the tool; the preview line is lamp-coloured, a refused one hazard.
- [ ] **Step 3: `npm run check`; the spec on both projects.** Expected: PASS. **Commit** `feat: road and belt tools on the map`

---

### Task 19 (E19): Story, news and Codex

**Files:** `src/sim/story/{beats,story,codex}.ts`, `src/data/codex.ts`, `src/data/companions/{veteran,narrator}.ts`, `src/data/copy.ts`, `src/ui/tabs/{codexFacts.ts,FinanceTab.tsx}`; tests `tests/sim/story/*.test.ts`, `tests/data/{companions,copy}.test.ts`, `tests/ui/codexFacts.test.ts`

- [ ] **Step 1: Write the failing tests** — beats `ev.firstLab`, `ev.firstPatent`, `ev.patentLost` (a rival patents a node the player had points in or in the queue), `ev.firstHaul` fire once each; Codex entries `mech.research`, `mech.patents`, `mech.licences`, `mech.haulers`, `mech.skills`, `mech.training`, `mech.care` open with their first event; news sentences for the five patent events; facts from the data for each.
- [ ] **Step 2: Implement the copy.** Ox: dry, blunt, "boss". Codex: plain reference voice.
- [ ] **Step 3: `npm run check`.** Expected: PASS. **Commit** `feat: Ox, the news and the Codex know research and haulage`

---

### Task 20 (E20): Time away and performance

**Files:** `src/sim/offline.ts`, `src/ui/screens/AwayScreen.tsx`, `bot/scenes.ts` (rival bench with research, care, haulage), `tests/sim/offline.test.ts`, `tests/perf/sim.perf.test.ts`

- [ ] **Step 1: Write the failing tests** — `AwaySummary` gains `nodesDone: ResearchId[]`, `trained: number`, `hauledKg: number`, `licencesLost: number`; `eight hours away with labs, licences, courses and haulers keep every invariant` (480 h coarse, `checkInvariants` each hour, royalties paid while cash lasts); perf test over a bench that uses the new systems.
- [ ] **Step 2: Implement; profile; fix what costs more than 10%.** Expected: median fine tick < 4 ms, slowest tick < 100 ms, encode < 60 ms, 480 h catch-up < 10 s.
- [ ] **Step 3: `npm run check`, `npm run bot`.** Expected: PASS. **Commit** `perf: the new systems keep the tick budget; the away page reports them`

---

### Task 21 (E21): End-to-end and docs

**Files:** `e2e/research.spec.ts` (patent race, licence), the other new specs, `README.md`, `docs/superpowers/specs/2026-10-27-planetary-mining-operations-design.md` (log), the design's status line, A1's Low-graphics numbers, `docs/superpowers/plans/2026-12-24-m2b-handover.md`

- [ ] **Step 1: e2e** `win a patent race against a rival` and `buy a licence` on both viewports; run every new or changed spec locally on both projects.
- [ ] **Step 2: Docs** — README (what M2b adds, keys, tests), spec log with every tuned number, handover (state, how to verify, what comes next: M3).
- [ ] **Step 3: `npm run check`, `npm run bot`, `npm run build && npm run size`, app smoke under `xvfb-run`.** Expected: PASS, bundle < 1536 KiB.
- [ ] **Step 4: Commit** `docs: M2b in the README, the specs and a handover`, push, watch CI. Expected: all five jobs green.

## After Task 21

- Final review of the whole branch by one fresh reviewer (`superpowers:requesting-code-review`), base `9318a29`, with this plan, the design, Review Focus and the ledger's rulings. One fix pass, each fix test-first.
- Copy the ledger to `docs/superpowers/plans/2026-12-24-m2b-research-people-logistics.ledger.md` and commit it.
- After green CI the deploy branch may move forward (fast-forward only).
