# T1: Terraforming (dig, ring, build) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The player draws a trench by hand on an own section, watches a crew dig it, gets its regolith, and builds city infrastructure on the plot inside a closed ring.

**Architecture:** A dig is plain data in the game state (save version 5): one smooth line per trench on top of the seed terrain. One pure geometry module serves the simulation, the preview and the picture. The simulation plans, pays, digs and fills in; the shared world never changes, and one lookup joins its plots with the city plots of the digs. The picture is a mesh of its own in a hole that the stencil buffer cuts into the ground, so no terrain chunk is built again.

**Tech Stack:** unchanged (TypeScript 6 strict, Vite 8, Preact + Signals, three 0.186.1, Vitest 4 + fast-check, Playwright 1.63, Electron). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-t1-terraforming-design.md` (called "the design" below). Executors read both.

**Repository and branch:** `/home/user/Planetary-Mining-Operations`, branch `claude/wonderful-johnson-l48jex`, base `689857c`. Every task ends with a commit and `git push -u origin claude/wonderful-johnson-l48jex`.

## Context

M2b is complete. The owner approved the design on 2026-12-27 and asked for the build in the same message, so nobody waits for a review of this plan. One session implements every task, then reviews the whole branch in a separate pass. A2 (city overhaul) is not part of this plan.

## Global Constraints

- Numbers of the design, all in `DIG` (`src/data/balance.ts`): trench 0.4 units wide, 0.15 deep; 10 t of regolith, LM 250 plus the market price of that regolith, and 10 game minutes for a unit of length; a plot needs a free circle of radius 0.75 and 2.2 units to every other plot, and costs LM 5,000 and 30 game minutes more; at most 4 new plots and 60 units of trench a section; fill-in costs LM 200 and 10 t of regolith a unit.
- Determinism: same seed and same commands give the same state hash. No `Math.random`, no `Date`, no random numbers in `src/sim/**` and `src/shared/**`.
- Money in integer cents, goods in integer kg. `checkInvariants` stays `[]` after every step, half-done digs included.
- `worldOf(state)` is shared by every game on a seed. Nothing writes to it.
- Commands are a trust boundary: the simulation checks the number of points, their values and the section, and never trusts the preview.
- Save version 5. Saves of versions 1 to 4 load. A game saved in the middle of a dig goes on with the same hash.
- Every rule holds for every company. The rival AI does not dig.
- Copy: plain English, short sentences, "Click", never "tap"; game time only; no emoji. Each `CommandError` has a sentence in `ERROR_COPY` and in the pinned table of `tests/data/copy.test.ts`. Companion lines at most 220 characters, Codex bodies at most 80 words.
- Reduced motion: no dust and no bounce.
- Budgets: under 300 draw calls and 1.5 M triangles at altitudes 1.5 and 4 (`e2e/budgets.spec.ts`); median fine tick under 4 ms (`tests/perf`).
- No edge of a trench shows steps at town altitude.
- The UI fits 1280×720 and 1920×1080 at 100%.
- No model names in commits, code or docs. No pull request. Never merge a `design/*` branch.
- The check before every push: `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`.

## Review Focus

1. **A stroke that no careful person draws:** a scribble, a knot, a stroke round the Moon, 100,000 points, `NaN`. The game answers with a plan or a reason, never throws, and stays quick. Test in Task 3 (`any stroke gives a plan or a reason, and never throws`).
2. **The section goes to another company, or back to the Lunar Authority, while the crew digs.** Books and goods stay whole. The work waits for an owner, then goes on. Test in Task 5 (`a dig waits for an owner and goes on for the next one`).
3. **Eight hours away during a dig.** Coarse steps give the same regolith, the same plot and the same books as fine ticks. Test in Task 4 (`coarse steps dig what fine ticks dig`).
4. **A ring filled in while the last bus from its demolished building still drives,** then saved and loaded. The save loads and goes on with the same hash. Test in Task 5 (`a bus from a filled plot survives a save`).
5. **The pointer leaves the window, or the page loses focus, while the player draws.** The stroke ends there. The next press starts a new one, and the map pans again once the tool is down. Test in Task 10 (`a stroke ends when the pointer is lost`).

## Decisions of this plan

The design leaves these open. Each one is a ruling; the cost if wrong is a number or a rule to change later.

| Topic | Decision | Reason |
|---|---|---|
| Line of a trench | Flat (east, north) units round the hub of the section, rounded to 0.001, a point every 0.2. The state keeps the finished line, not the raw stroke. | Small saves, and the shape never changes with a later smoothing. |
| Closed line | Ends that come within 0.6 units close; what runs past the meeting point goes. | A hand never meets the start exactly. |
| Distances of the middle line | 0.95 from the middle of a plot (0.75 room + half a trench); 0.6 from another trench or from itself; 0.35 from a road; 0.45 from a haul road. | Edges and piles do not touch what stands there. |
| Haul roads and rings | 1.4 units for both rules: a haul road bends round the middle of a ring at that distance, and no new middle comes nearer to a haul road. | The smallest ring reaches out to 1.15 units and a haul road is 0.3 wide. |
| Shortest trench | 1 unit (40 m). | A slip of the hand is no order. |
| Time | The plot needs its 30 minutes after the trench. The regolith comes in step with the trench. | The design gives both numbers. |
| A ring in work | Its plot counts for the limit and for all distances, but nobody can build there until the work is done. | No second dig can take its room. |
| Running dig | Cannot be filled in and cannot be stopped. | The money is spent and the regolith half out. |
| Price | `market.regolith.lastCents` at the start of the dig. | It is the price the player sees. |
| Picture of a plot | The ground inside rises to a level pad, 0.03 units above the highest ground there. | In 99% of places the ground inside differs by less than 0.4 units. A pad that only rises needs no hole. |

---

## File map

| File | Change | Task |
|---|---|---|
| `src/shared/dig.ts` (new) | Smooth stroke, length, distance, point along, inside, middle of a ring | 1 |
| `src/data/balance.ts` | `DIG` | 1 |
| `src/sim/state.ts`, `src/save/migrations.ts`, `scripts/regen-save-fixture.run.ts` | `digs`, version 5 | 2 |
| `src/sim/build/plots.ts` (new) | World plots and city plots under one lookup | 2 |
| `src/sim/build/digs.ts` (new) | `Dig`, `planDig`, `dig`, `fillIn`, `digSystem` | 2 to 5 |
| `src/sim/build/sections.ts`, `src/sim/world/roads.ts` | Road grid that knows rings and trenches | 2 |
| `src/sim/{build/routes,build/roadTool,build/construction,people/commute,haul/roads,rivals/haulage,rivals/solvency,views}.ts` | City plots, owner change | 2, 5, 6, 7 |
| `src/sim/{commands,engine,events,invariants}.ts`, `src/data/copy.ts` | Commands, errors, system, event, checks | 3 to 5 |
| `src/data/buildings.ts` | `city` flag and `canStandOn` | 6 |
| `src/worker/{protocol,simHost}.ts`, `src/client/simClient.ts` | `planDig` question | 7 |
| `src/render/world/relief.ts` (new) | Height of the changed ground, its mesh, its hole | 8 |
| `src/render/world/digLayer.ts` (new) | The layer: finished and running digs | 8, 9, 12 |
| `src/render/{renderer,materials}.ts`, `src/render/globe/chunkStreamer.ts`, `src/render/post/composer.ts` | Stencil hole, ground with pads, strokes, picking | 8 to 10 |
| `src/client/mapTool.ts`, `src/ui/shell/{ToolBar,MapCanvas,ContextPanel,SceneMarks}.tsx`, `src/ui/shell/sectionOf.ts`, `src/render/world/toolLayer.ts` | Dig tool, trench panel | 10, 11 |
| `src/ui/tabs/BuildTab.tsx` | City plots in the Build tab | 11 |
| `src/data/{codex,companions/*}.ts`, `src/sim/story/*.ts`, `README.md`, `CLAUDE.md`, `e2e/dig.spec.ts` (new) | Words, story, end-to-end tests, handover | 13 |

---

### Task 1: The shape of a trench

**Files:**
- Create: `src/shared/dig.ts`
- Modify: `src/data/balance.ts`
- Test: `tests/shared/dig.test.ts`

**Interfaces:**
- Produces, `src/shared/dig.ts`:
  - `type Flat = readonly [number, number]`: east and north of a hub, in map units
  - `interface Stroke { line: Flat[]; closed: boolean }`. A closed line does not repeat its first point.
  - `smoothStroke(raw: readonly Flat[]): Stroke`
  - `strokeLength(s: Stroke): number`
  - `nearest(s: Stroke, p: Flat): { d: number; at: number }`: distance to the line, and how far along it
  - `along(s: Stroke, at: number): { p: Flat; dir: Flat }`: the point and the direction there, clamped or wrapped
  - `inside(s: Stroke, p: Flat): boolean`: false for an open line
  - `roomiest(s: Stroke, room: (p: Flat) => number): { p: Flat; room: number } | null`: the inside point with the most room by a caller's measure
- Produces, `src/data/balance.ts`: `DIG = { width: 0.4, depth: 0.15, kgPerUnit: 10_000, centsPerUnit: 25_000, minutesPerUnit: 10, minLength: 1, maxLength: 60, plotRoom: 0.75, plotCents: 500_000, plotMinutes: 30, maxPlots: 4, fillCentsPerUnit: 20_000 } as const`

- [ ] **Step 1: Write the failing tests**

```ts
const circle = (r: number, from: number, to: number, n = 80): Flat[] => /* n + 1 points */;
it('a straight stroke keeps its ends and gets a point every 0.2 units', …)
  // smoothStroke([[0,0],[2,0]]): closed false, first [0,0], last [2,0], 11 points, length 2
it('a shaky hand gives a smooth line', …)
  // points on [0,0]→[6,0] every 0.05, ±0.04 aside in turn: every point within 0.03 of the axis
it('a line that comes back near its start closes', …)
  // circle(1, 0, 1.9 * PI): closed, length 2*PI ± 3%, each point 0.96 to 1.04 from the middle
it('a line that runs past its start loses the rest', …)
  // circle(1, 0, 2.3 * PI): closed, length 2*PI ± 3%
it('a line whose ends stay apart stays open', …)   // circle(1, 0, 1.5 * PI): closed false
it('a short hook does not close', …)               // [0,0],[1,0],[1,0.3],[0,0.3]: closed false
it('finds the nearest point of a line and how far along it lies', …)
  // straight 2 units: nearest(s, [1.3, 0.5]) → d 0.5, at 1.3; a closed line counts its last side
it('gives the point and the direction at a length', …) // along(s, 1.3) → p [1.3, 0], dir [1, 0]
it('knows what lies inside a ring', …)             // circle: [0.5, 0] true, [1.5, 0] false
it('finds the roomiest place in a ring', …)
  // room = nearest(ring).d: p within 0.05 of [0, 0], room 1 ± 0.03; room = () => -1 gives it too
it('any finite stroke gives finite points on the grid of 0.001', …) // fast-check, 0 to 200 points
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run --project unit tests/shared/dig.test.ts`
Expected: FAIL, `src/shared/dig.ts` does not exist

- [ ] **Step 3: Implement `src/shared/dig.ts` and `DIG`**

`smoothStroke`: drop points nearer than 0.05 to the last kept one; close (below); resample every 0.2; six passes of (1, 2, 1)/4 with fixed ends, a ring wrapped and scaled back to its area; resample again; round to 0.001. Close when the path is 2.4 or longer: take the nearest pair between the first and the last part of the path (each a quarter of it, 1.5 at most); below 0.6 apart, the line runs from one to the other and drops both tails. `roomiest`: a grid over the bounding box with a step of max(0.15, size/40), then three rounds round the best cell, each with half the step.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx vitest run --project unit tests/shared/dig.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(dig): the shape of a hand-drawn trench`

---

### Task 2: Digs in the state, save version 5 and city plots

**Files:**
- Create: `src/sim/build/plots.ts`, `src/sim/build/digs.ts` (types only), `tests/fixtures/saves/v4-rivals.json`
- Modify: `src/sim/state.ts`, `src/sim/world/types.ts`, `src/save/migrations.ts`, `src/sim/build/{sections,routes,roadTool}.ts`, `src/sim/world/roads.ts`, `src/sim/people/commute.ts`, `src/sim/haul/roads.ts`, `src/sim/rivals/haulage.ts`, `src/data/copy.ts` (`PLOT_KIND_NAMES.city = 'City plot'`)
- Test: `tests/save/save.test.ts`, `tests/sim/build/plots.test.ts`, `tests/helpers/digs.ts`

**Interfaces:**
- Consumes: `Flat`, `Stroke` (Task 1)
- Produces:

```ts
// src/sim/build/digs.ts
export interface Dig extends Stroke {
  id: number;
  sectionId: number;
  /** The middle of the plot inside; null for a plain trench. */
  middle: Flat | null;
  /** Game minutes worked and needed: the trench first, then the plot. */
  minutes: number;
  workMinutes: number;
  /** Regolith of the whole trench, and what of it the depot has. */
  kg: number;
  givenKg: number;
  /** What the dig keeps on the books as land, and the price of the regolith still in the ground. */
  landCents: number;
  soilCents: number;
}
export const digDone = (d: Dig): boolean => d.minutes >= d.workMinutes;
// src/sim/build/plots.ts
export const CITY_PLOTS = 1_000_000;                                   // plot id = CITY_PLOTS + dig id
export function plotOf(state: GameState, id: number): Plot | undefined; // world plot, or a done ring's
export function cityPlots(state: GameState): Plot[];                    // done rings only
export function ringMiddles(state: GameState, sectionId: number): Vec3[]; // rings in work too
export type PlotKind = … | 'city';                                      // src/sim/world/types.ts
export const RING_ROOM = 1.4;                                           // src/sim/haul/roads.ts
// tests/helpers/digs.ts
export function ringAt(s: GameState, sectionId: number, nth?: number): Vec3[]; // a legal ring stroke
export function putRing(s: GameState, sectionId?: number, over?: Partial<Dig>): Dig; // done, unpaid
```

- [ ] **Step 1: Make the version 4 fixture with the code as it is**

Run: `npm run fixtures && git status --short tests/fixtures`
Expected: one new file, `tests/fixtures/saves/v4-rivals.json`

- [ ] **Step 2: Write the failing tests**

```ts
// save.test.ts
it('a version 4 save loads as version 5, without digs', …)
  // fromSaveFile(v4fixture): SAVE_VERSION 5, state.digs toEqual [], checkInvariants [], 60 steps run
// plots.test.ts, with putRing(s)
it('a finished ring is a plot of its section; a ring in work is none', …)
  // plotOf(s, CITY_PLOTS + dig.id): kind 'city', sectionId HOME, deposit null; minutes 0 → undefined
it('leaves the shared world alone', …)     // worldOf(s).plots.length unchanged, plotOf(s, 3) is plots[3]
it('a road runs to a city plot and across its trench', …)
  // connectToNetwork(gridFor(s, HOME), net, plot.dir, …) not null; plotRoute(s, HOME, hub, city) not null
it('a new road keeps off the middle of a ring', …)
  // planRoad between two points on both sides of a ring: no cell within 0.6 of the middle
it('removing a road keeps a city building joined', …) // removeRoad on its only road → ROAD_IN_USE
it('a bus drives to a building on a city plot', …)    // tripGeometry with originPlotId = the city plot
it('a haul road bends round a ring at 1.4 units', …)  // haulPoints: every point ≥ 1.39 from the middle
it('two games on one seed do not share a ring', …)    // gridFor of a second state: cost unchanged
```

- [ ] **Step 3: Run them to see them fail**

Run: `npx vitest run --project unit tests/save tests/sim/build/plots.test.ts`
Expected: FAIL (`digs` missing, `plots.ts` missing)

- [ ] **Step 4: Implement**

Migration `4: (s) => ({ ...s, digs: [] })`. `gridFor` returns the world's grid for a section without digs. Otherwise it copies `nearPlot` and `cost`, marks the cells within 0.6 of each ring middle and triples the cost on trench cells, so that a road crosses a trench and does not follow it. A `WeakMap` by state keeps that grid per section, valid while the list of dig ids is the same. `plotRoute`, `tripGeometry`, `removeRoad` and the rivals' `links` use `plotOf`; `tripGeometry` falls back to the hub for a plot that is gone. `haulPoints` also bends round `ringMiddles` of both sections, at `RING_ROOM`.

- [ ] **Step 5: Run the whole unit suite**

Run: `npx tsc --noEmit -p . && npx vitest run --project unit`
Expected: PASS

- [ ] **Step 6: Commit** `feat(dig): digs in the state, save version 5 and city plots`

---

### Task 3: Plan and order a dig

**Files:**
- Modify: `src/sim/build/digs.ts`, `src/sim/commands.ts`, `src/sim/engine.ts`, `src/data/copy.ts`
- Test: `tests/sim/build/digs.test.ts`, `tests/data/copy.test.ts`

**Interfaces:**
- Consumes: `smoothStroke`, `roomiest`, `nearest` (Task 1); `ringMiddles`, `plotOf`, `gridFor`, `ringAt` (Task 2)
- Produces:

```ts
export type NoPlot = 'small' | 'nearPlot' | 'full' | 'cutOff';
export interface DigPlan {
  points: Vec3[]; closed: boolean; length: number;
  middle: Vec3 | null;
  /** Why a closed line makes no plot; null when it does, and for an open line. */
  noPlot: NoPlot | null;
  cents: number; kg: number; minutes: number;
  /** Why nobody can dig it, and the parts of the line at fault. */
  error: CommandError | null; bad: Vec3[][];
}
planDig(state, sectionId: number, points: Vec3[], actor = PLAYER): DigPlan | CommandError
dig(state, cmd: { sectionId: number; points: Vec3[] }, actor = PLAYER): CommandResult
// Command: | { t: 'dig'; sectionId: number; points: Vec3[] }
// CommandError: TOO_SHORT, TOO_STEEP, ON_ROAD, ON_PLOT, ON_TRENCH, TRENCH_LIMIT
export const NO_PLOT_COPY: Record<NoPlot, string>  // src/data/copy.ts
```

- [ ] **Step 1: Write the failing tests**

```ts
it('a trench costs LM 250 and the price of 10 t of regolith a unit', …)
  // 2 units at 4,000 cents a tonne: cents 130_000, kg 20_000, minutes 20, middle null, error null
it('a ring costs LM 5,000 and 30 minutes more and shows its plot', …)
it('orders what the plan shows', …)
  // dig → ok; one Dig with the plan's kg and minutes; cash down by plan.cents;
  // section.landCents and books.landCents up by plan.cents; checkInvariants []
it.each([…])('refuses a dig %s', …)
  // before founding NOT_FOUNDED; section 9999 UNKNOWN_ID; a neighbour NOT_OWNED; across the border and
  // past 14 units OUTSIDE_SECTION; steep ground TOO_STEEP; along a road ON_ROAD; along a haul road
  // ON_ROAD; past a build plot, the hub and a deposit ON_PLOT; over a trench and over itself ON_TRENCH;
  // 0.5 units TOO_SHORT; more than what is left of 60 units TRENCH_LIMIT; no cash INSUFFICIENT_CASH
it('marks only the part at fault', …)      // a line whose last 2 units lie on a road: bad covers those
it('a dig may pass under a belt', …)
it('says why a closed line makes no plot', …)
  // radius 0.8 'small'; round a build plot 'nearPlot'; the fifth ring 'full'; error stays null
it('a ring in work keeps its room', …)     // a second ring 1.5 beside a running one: 'nearPlot' or ON_*
it('works for a rival company too', …)
it('any stroke gives a plan or a reason, and never throws', …)
  // fast-check: any doubles, NaN, huge lists; 100_000 points answer in under 50 ms
it('puts the order on the state only when it is legal', …) // hash unchanged after each refusal
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run --project unit tests/sim/build/digs.test.ts tests/data/copy.test.ts`
Expected: FAIL (`planDig` missing)

- [ ] **Step 3: Implement**

Checks in order: company, section, owner; more than 2,000 points → TRENCH_LIMIT; a point that is no number, or more than 90° from the hub → OUTSIDE_SECTION. Then smooth, then judge each point of the line: outside, steep (the middle and both edges, 0.2 aside), plot (0.95), road (0.35; haul road 0.45), trench (0.6; its own line where it is more than 1.2 further along), limit. `bad` joins neighbours at fault; `error` is the first one along the line. A middle needs `plotRoom` to its own trench and to roads, 2.2 to plots and other ring middles, 1.4 to haul roads, a passable cell in `hubComponent`. `ERROR_COPY` lines:

| Code | Sentence |
|---|---|
| TOO_SHORT | A trench needs 40 m at least. |
| TOO_STEEP | The ground is too steep to dig there. |
| ON_ROAD | Keep the trench off the roads. |
| ON_PLOT | Keep the trench away from plots and buildings. |
| ON_TRENCH | A trench cannot cross another one, or itself. |
| TRENCH_LIMIT | A section takes 2.4 km of trench at most. |

`NO_PLOT_COPY`: small "Too small for a plot. Draw it wider."; nearPlot "Too close to another plot to make one."; full "This section has its 4 new plots, so it makes no plot."; cutOff "No road reaches the middle, so it makes no plot."

- [ ] **Step 4: Run the tests to see them pass**, then the whole unit suite

Run: `npx tsc --noEmit -p . && npx vitest run --project unit`
Expected: PASS

- [ ] **Step 5: Commit** `feat(dig): plan and order a trench`

---

### Task 4: The crew digs

**Files:**
- Modify: `src/sim/build/digs.ts`, `src/sim/engine.ts`, `src/sim/events.ts`, `src/sim/invariants.ts`, `src/sim/offline.ts` (where it counts finished haul roads)
- Test: `tests/sim/build/digs.test.ts`, `tests/save/save.test.ts`

**Interfaces:**
- Consumes: `Dig`, `digDone`, `dig` (Tasks 2 and 3)
- Produces: `digSystem: System` (id `'dig'`, right after construction); event `Of<{ t: 'digDone'; digId: number }>`

- [ ] **Step 1: Write the failing tests**

```ts
it('the regolith comes in step with the trench', …)
  // 2-unit dig: after 10 minutes the depot has 10_000 kg more, after 20 all 20_000
it('the regolith goes on the books at its price, the rest stays land', …)
  // after a 2-unit dig: pool basis +80_000 cents, section.landCents 50_000, net assets unchanged
it('a ring opens its plot after the levelling, not before', …)
  // plotOf undefined one minute before the end; then kind 'city'; one digDone event for the company
it('the depot takes the regolith above its cap', …)
it('coarse steps dig what fine ticks dig', …)
  // the same ring in 2 coarse steps and in 120 fine ticks: same givenKg, landCents, soilCents 0
it('books and goods stay whole at every minute', …)   // checkInvariants [] after each fine tick of a ring
it('two digs run side by side', …)
// save.test.ts
it('a save in mid-dig goes on with the same hash', …) // save after 25 minutes, 200 steps on both
```

- [ ] **Step 2: Run them to see them fail.** Run: `npx vitest run --project unit tests/sim/build/digs.test.ts tests/save`. Expected: FAIL
- [ ] **Step 3: Implement `digSystem`.** For each dig that is not done and whose section has an owner: add `dtMinutes`; the trench share is `min(1, minutes / trench minutes)` with trench minutes = `workMinutes` less 30 for a ring; hand out `round(kg × share) - givenKg` with the same share of `soilCents` moved from land to goods (`receiveGoods`). New invariants: `givenKg` between 0 and `kg`, `soilCents` at least 0 and 0 when done, and every building stands on a plot that exists.
- [ ] **Step 4: Run the whole unit suite.** Run: `npx tsc --noEmit -p . && npx vitest run --project unit`. Expected: PASS
- [ ] **Step 5: Commit** `feat(dig): the crew digs and the depot gets the regolith`

---

### Task 5: Fill in, and a change of owner

**Files:**
- Modify: `src/sim/build/digs.ts`, `src/sim/commands.ts`, `src/sim/engine.ts`, `src/sim/rivals/solvency.ts`, `src/data/copy.ts`
- Test: `tests/sim/build/digs.test.ts`, `tests/sim/rivals/solvency.test.ts` (or where its tests live)

**Interfaces:**
- Produces: `fillIn(state, { digId }: { digId: number }, actor = PLAYER): CommandResult`; `fillCost(d: Pick<Dig, 'kg'>): BuildingDef['cost']` (LM 200 a unit and the regolith it gave); Command `{ t: 'fillIn'; digId: number }`; errors `DIGGING` "Wait until the crew has finished this trench." and `PLOT_IN_USE` "Demolish the building on its plot first."

- [ ] **Step 1: Write the failing tests**

```ts
it('fill-in takes LM 200 and 10 t of regolith a unit and writes the land off', …)
  // 2-unit dig, done: cash −40_000, depot −20_000 kg, digs [], section.landCents back, write-offs up
it.each([…])('refuses to fill in %s', …)
  // UNKNOWN_ID; NOT_OWNED; a running dig DIGGING; a ring with a building PLOT_IN_USE;
  // regolith sold INSUFFICIENT_MATERIALS; no cash INSUFFICIENT_CASH
it('a filled ring gives its plot and its length back', …) // plotOf undefined; a fifth ring is legal
it('a bus from a filled plot survives a save', …)
  // home on a city plot, its bus on the road, demolish, fillIn, save, load: same hash after 60 steps
it('digs and city plots stay with the section', …)
  // takeOverSection: dig kept, landCents and soilCents 0, building works for the winner, invariants []
it('a dig waits for an owner and goes on for the next one', …)
  // returnSection in mid-dig: minutes stand still for 60 steps; ownSection by a rival: it finishes and
  // the rival's depot gets the rest at zero cost
it('a seized section with a ring that nobody buys leaves a loadable game', …)
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL (`fillIn` missing)
- [ ] **Step 3: Implement.** `releaseSection` sets `landCents` and `soilCents` of the section's digs to 0. `fillIn` deletes `originPlotId` from the section's trips that start at the plot, so that the save keeps their line.
- [ ] **Step 4: Run the whole unit suite.** Expected: PASS
- [ ] **Step 5: Commit** `feat(dig): fill in a trench; digs stay with the section`

---

### Task 6: City buildings on city plots, and the balance

**Files:**
- Modify: `src/data/buildings.ts`, `src/sim/build/construction.ts`, `src/data/copy.ts` (the text of `WRONG_PLOT_KIND` if it does not fit)
- Test: `tests/sim/build/construction.test.ts`, `tests/data/buildings.test.ts` (or where the defs are tested), `tests/sim/rivals/*.test.ts`

**Interfaces:**
- Produces: `BuildingDef.city: boolean`; `canStandOn(def: BuildingDef, plot: { kind: PlotKind; deposit: { goodId: RawGoodId } | null }): boolean` in `src/data/buildings.ts`

- [ ] **Step 1: Write the failing tests**

```ts
it('nine city buildings may stand on a city plot, and no other', …)
  // exactly crewQuarters, habitatDome, arcology, clinic, recreationCentre, trainingCentre, warehouse,
  // roverGarage, solarArray
it('builds crew quarters on a ring, joins them by road and houses people', …)
it('refuses a smelter, a mine and a lab on a ring', …)            // WRONG_PLOT_KIND
it('a garage on a ring sends buses; an array on a ring gives power', …)
it('demolish frees the city plot', …)
it('digging alone never raises net assets', …)
  // property over 1 to 4 legal strokes and prices 1,000 to 20,000 cents: equity after ≤ equity before
it('a rival neither digs nor builds on a city plot', …)           // 30 days, rival owns a ringed section
it('any order of digs, minutes, buildings, demolitions and fill-ins keeps books and goods whole', …)
  // property: checkInvariants [] after each step; total regolith = given − taken back − sold − used
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement**; `build` finds its plot with `plotOf` and asks `canStandOn`.
- [ ] **Step 4: Run the unit suite and the balance bot.** Run: `npx vitest run --project unit && npm run bot`. Expected: PASS
- [ ] **Step 5: Commit** `feat(dig): city buildings on city plots`

---

### Task 7: What the page sees and asks

**Files:**
- Modify: `src/sim/views.ts`, `src/worker/protocol.ts`, `src/worker/simHost.ts`, `src/client/simClient.ts`
- Test: `tests/sim/views.test.ts`, `tests/worker/simHost.test.ts`, `tests/client/simClient.test.ts`

**Interfaces:**
- Produces: `WorldView.digs: { id: number; sectionId: number; points: Vec3[]; closed: boolean; middle: Vec3 | null; length: number; kg: number; workMinutes: number; done: boolean }[]`; `WorldView.plots` includes the city plots; `MotionView.digs: { id: number; minutes: number }[]` (digs in work with an owner); `SimClient.planDig(sectionId: number, points: Vec3[]): Promise<DigPlan | CommandError>` over `{ t: 'planDig'; id; sectionId; points }` and `{ t: 'digPlan'; id; plan }`

- [ ] **Step 1: Write the failing tests**

```ts
it('the world view shows digs and city plots', …)
it('a new dig, a finished one and a filled one each change the world signature', …)
it('the motion view tells how far a dig is', …)
it('answers planDig with the plan the command would use', …)   // SimHost: plan.cents equals the cash spent
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole unit suite.** Expected: PASS
- [ ] **Step 5: Commit** `feat(dig): the page sees digs and asks for plans`

---

### Task 8: The trench in the ground

**Files:**
- Create: `src/render/world/relief.ts`, `src/render/world/digLayer.ts`
- Modify: `src/render/materials.ts`, `src/render/post/composer.ts`, `src/render/globe/{chunkStreamer,chunkGeometry}.ts`, `src/render/renderer.ts`
- Test: `tests/render/digs.test.ts`

**Interfaces:**
- Consumes: `Stroke`, `nearest`, `along` (Task 1); `WorldView.digs` (Task 7)
- Produces: `createRelief(seed: Terrain, radius: number, digs: WorldView['digs']): Relief` with `Relief { height(dir: Vec3): number; trench(d, from?, to?): BufferGeometry; lid(d, from?, to?): BufferGeometry }`; `class DigLayer { setWorld(w); setMotion(m); update(time, view); dispose() }`

- [ ] **Step 1: Write the failing tests**

```ts
it('the floor lies 0.15 under the ground and the rim closes below it', …)
  // middle of the line: height seed − 0.15 ± 0.015; 0.45 aside: the mesh ends 0.02 to 0.04 under seed
it('a pile runs along both edges', …)          // 0.27 aside: 0.02 to 0.08 above seed
it('has no step across a wall or along an edge', …)
  // neighbours of a row differ by less than 0.075 in height; rows at most 0.08 apart
it('normals follow the surface, at the round ends too', …)   // each within 25° of the face normals
it('a line beside another one keeps the ridge between them', …) // 0.6 apart: no sheet over the other
it('the lid covers the hole and no more', …)   // every lid point 0.24 or less from the line
it('merges finished digs of a section', …)     // 5 done digs in one section: 3 meshes
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement the relief and the stencil hole**

Columns across at 0, ±0.05, 0.1, 0.135, 0.17, 0.205, 0.24, 0.275, 0.32, 0.37, 0.44, rows every 0.08. Heights come from the true distance to the nearest trench line: `wall = smoothstep(0.1, 0.205, d)`; `floor = seed − 0.15 + 0.012·noise`; `h = floor + (seed − floor)·wall`; past 0.2 a pile with its crest at `0.045·(1 + 0.55·noise)` between 0.27 and 0.28, falling to 0.03 under the ground at 0.44. Normals come from the height function, not from the triangles. Soil colour: the ground's own colour, 0.18 towards the regolith tone on the pile, 0.35 darker on the floor and the feet of the walls, and the plain ground colour at the rim.

The hole, with a depth-stencil buffer in the composer target and in the canvas:

| Order | Mesh | Stencil and depth |
|---|---|---|
| −3 | lid: a strip 0.232 to each side at seed height, no colour | writes 1; the vertex shader pulls it `0.01 + 0.004 × distance` towards the camera |
| −2 | ground chunks | write 0 where they pass the depth test |
| −1 | unlid: the same strip | where 1 is left: writes 0 and sets the depth back to far |
| 0 | trench, then everything else | see a true hole |

The skirts of the chunks leave the shadow pass (`onBeforeShadow` narrows the draw range to the 32 × 32 × 6 grid indices).

- [ ] **Step 4: Run the tests to see them pass**, then the unit suite. Expected: PASS
- [ ] **Step 5: Look at it.** Build with `npm run build:e2e`, put three digs into the demo scene by command, take pictures at altitudes 1.5, 4, 9, 20 and 40 in both qualities, and look at each: no steps, no gaps, no dark bands, roads flat across. Fix what shows.
- [ ] **Step 6: Commit** `feat(dig): trenches in the picture`

---

### Task 9: The new plot in the picture

**Files:**
- Modify: `src/render/world/{relief,digLayer,plotLayer,picking,roadLayer,lightLayer,beltLayer}.ts`, `src/render/renderer.ts`, `src/data/buildings.ts` if the plot marks need the kind
- Test: `tests/render/digs.test.ts`, `tests/render/ground.test.ts`

**Interfaces:**
- Consumes: `createRelief` (Task 8), `RING_ROOM`
- Produces: `class ShapedGround implements Terrain` (`setDigs(digs): boolean`, true when a pad came or went): the seed terrain plus finished pads. Every layer but the chunks reads it. `MapPick.kind` gets `'dig'`.

- [ ] **Step 1: Write the failing tests**

```ts
it('the ground of a pad is level and never lower than the seed', …)
  // within 0.7 of the middle: one height, 0.03 above the highest seed height there; at 1.1: seed
it('a pad never reaches over its own trench', …)    // pad vertices keep 0.2 or more from the line
it('a free city plot shows corner marks, also when another one goes at the same time', …)
it('a click on a city plot picks the plot, a click on the trench picks the dig', …)
it('a road draws flat over a trench and follows a pad', …)
it('no lamp and no belt foot stands in a trench', …)
it('a haul road that a new ring bends is drawn anew', …)
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement.** The pad is a disc mesh: level to 0.7, then an even slope to the seed ground at 1.1, clipped 0.2 from its line. Where a road or a haul road crosses a trench, a low deck in the road's colour closes the sides under the ribbon.
- [ ] **Step 4: Run the unit suite.** Expected: PASS
- [ ] **Step 5: Look at it** as in Task 8, with crew quarters on one ring.
- [ ] **Step 6: Commit** `feat(dig): city plots in the picture`

---

### Task 10: The dig tool

**Files:**
- Modify: `src/client/mapTool.ts`, `src/render/renderer.ts`, `src/render/world/toolLayer.ts`, `src/ui/shell/{ToolBar,MapCanvas,ContextPanel}.tsx`, `src/ui/shell` styles
- Create: `src/render/camera/pen.ts` (the pointer of the dig tool)
- Test: `tests/client/mapTool.test.ts`, `tests/render/pen.test.ts`, `tests/render/tools.test.ts`, `tests/ui/tools.test.ts`

**Interfaces:**
- Consumes: `SimClient.planDig`, `DigPlan` (Tasks 3 and 7), `smoothStroke` (Task 1)
- Produces: `DigTool { kind: 'dig'; sectionId: number; stroke: Vec3[]; drawing: boolean; plan: DigPlan | null; error: CommandError | null }`, `digTool(sectionId)`, `penDown/penMove/penUp`; `createPen(canvas, { on(): boolean; draw(phase: 'down' | 'move' | 'up', x: number, y: number): void }): { dispose(): void }`; `RendererOptions.onDraw?(phase, dir: Vec3 | null)`; `GameRenderer.setDrawing(on: boolean)`; `ToolPreview` gets `width?: number`, `bad?: Vec3[][]`, `plots?: Vec3[]`

- [ ] **Step 1: Write the failing tests**

```ts
// pen.test.ts, with a fake canvas as in cameraController.test.ts
it('the left button draws and the camera does not move', …)
it('the right button, the wheel and the keys still move the map', …)
it('a stroke ends when the pointer is lost', …)
  // pointercancel, lostpointercapture, blur, and a move without a pressed button each send one 'up';
  // the next press sends 'down' again
it('does nothing while no dig tool is in hand', …)
// mapTool.test.ts
it('a stroke asks for a plan while it grows, one question at a time, and keeps the last answer', …)
it('an answer to an older stroke does not replace a newer one', …)
it('right-click takes back the stroke, then puts the tool down', …)
it('offers Dig only with a plan that has no error', …)   // cmd { t: 'dig', sectionId, points: stroke }
it('previews the smooth line, its red parts and the plot', …)
// ui/tools.test.ts
it('tells the cost, the regolith and the time, and why there is no plot', …)
  // '80 m of trench for LM 1,300: 20 t of regolith in 20 min.' and '… New plot inside.'
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement.** The pen listens in the capture phase, as the view of Sol does. The page thins the stroke to a point every 0.1 units. The preview is 0.4 units wide. "Dig" stands beside "Edit roads" in the section panel. After an order the tool starts afresh, like the road tool. Text before the first stroke: "Hold the left button and draw a trench. A line that comes back to its start makes a new plot." Meta line: "Right-click takes back the line. Esc puts the tool down. W, A, S and D move the map."
- [ ] **Step 4: Run the unit suite.** Expected: PASS
- [ ] **Step 5: Try it** in the e2e build: draw a trench and a ring by mouse, look at the preview at altitudes 4 and 16.
- [ ] **Step 6: Commit** `feat(dig): draw a trench by hand`

---

### Task 11: Panels for trenches and city plots

**Files:**
- Modify: `src/ui/shell/{ContextPanel,SceneMarks}.tsx`, `src/ui/shell/sectionOf.ts`, `src/ui/tabs/BuildTab.tsx`, `src/client/testApi.ts`
- Test: `tests/ui/sectionOf.test.ts`, `tests/ui/purpose.test.ts` or a new `tests/ui/cityPlots.test.ts`

**Interfaces:**
- Consumes: `fillCost`, `canStandOn`, `MapPick 'dig'`, `WorldView.digs`, `MotionView.digs`

- [ ] **Step 1: Write the failing tests**

```ts
it('the section of a trench is the section it lies in', …)
it('a city plot has a name of its own', …)              // 'City plot 1' after the build plots
it('lists nine buildings for a city plot, none of them a factory', …)
it('tells how far a dig is and when it is ready', …)    // 'Digging, 40%' and the time left
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement.** Panel "Trench" with status, length, regolith and, while it runs, the time left; `Confirm` "Fill in" with the question "Fill in this trench? It costs LM 400 and takes back 20 t of regolith." `PLOT_ROLE.city`: "Level ground inside a trench. Homes, care, training, storage, garages and solar arrays can stand here."
- [ ] **Step 4: Run the unit suite.** Expected: PASS
- [ ] **Step 5: Commit** `feat(dig): panels for trenches and city plots`

---

### Task 12: The crew at work

**Files:**
- Modify: `src/render/world/digLayer.ts`, `src/render/world/models.ts` if a tool model is missing
- Test: `tests/render/digs.test.ts`

**Interfaces:**
- Produces: `digHead(d: { workMinutes: number; middle: Vec3 | null; length: number }, minutes: number, walk: number): { crew: number; dug: number; level: number }`: how far the crew has walked (0 to 1), how much of the line is open (units) and how far the plot has risen (0 to 1)

- [ ] **Step 1: Write the failing tests**

```ts
it('the crew walks from the hub, then the trench opens behind it', …)
  // dug 0 while crew < 1; the walk takes 20% of the trench time at most; dug = length at its end
it('the plot rises after the trench closes and ends flat', …)     // level 0 → 1, over the 30 minutes
it('the trench is open to the head and no further', …)            // heights past the head are the seed's
it('with reduced motion nothing flies and nothing bounces', …)    // 0 clods, 0 dust, level never past 1
it('a finished dig costs nothing a frame', …)                     // no geometry is built in update()
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL
- [ ] **Step 3: Implement.** Three or four workers in suits at the head, clods that fly to the piles, a few dust puffs, all from game time. When a ring is done in sight, its pad overshoots once by 0.03 and settles in 0.6 s of real time; not after a load.
- [ ] **Step 4: Run the unit suite.** Expected: PASS
- [ ] **Step 5: Look at it:** pictures at 10%, 50%, 95% and at the end, by day and at night, altitudes 1.5 and 4.
- [ ] **Step 6: Commit** `feat(dig): a crew digs in the picture`

---

### Task 13: Words, end-to-end tests and handover

**Files:**
- Create: `e2e/dig.spec.ts`, `docs/superpowers/plans/2026-12-27-t1-handover.md`
- Modify: `src/data/codex.ts` (`mech.digging`, `mech.plots`), `src/data/companions/{veteran,narrator}.ts`, `src/sim/story/{beats,story,codex}.ts`, `README.md`, `CLAUDE.md`, `e2e/budgets.spec.ts`
- Test: `tests/data/companions.test.ts`, `tests/data/codex.test.ts`, `tests/sim/story/*.test.ts`

- [ ] **Step 1: Write the failing unit tests**

```ts
it('the first finished dig has a line from the companion', …)   // beat 'ev.firstDig', once
it('the first dig opens its Codex entry', …)                    // 'mech.digging' at the order
```

- [ ] **Step 2: Implement the words** and see the tests pass.
- [ ] **Step 3: Write `e2e/dig.spec.ts`**, for both windows: draw a trench and see its regolith in the depot; draw a ring, let it finish, build crew quarters on it from the Build tab; click a trench and fill it in; a line over a road shows the reason and no Dig button.
- [ ] **Step 4: Run it.** Run: `npm run build:e2e && npx playwright test e2e/dig.spec.ts e2e/tools.spec.ts e2e/budgets.spec.ts --trace off`. Expected: PASS
- [ ] **Step 5: Budgets.** Add five digs, two of them rings, to the budget scene. Expected: under 300 draw calls and 1.5 M triangles at altitudes 1.5 and 4; `tests/perf` green.
- [ ] **Step 6: README, `CLAUDE.md` (T1: built, waits for the owner's acceptance), handover** with the state of T1 and A2.
- [ ] **Step 7: Commit** `feat(dig): story, Codex and end-to-end tests`

---

## Final checks

- `npm run typecheck && npm run lint && npx prettier --check . && npm test && npm run bot && npm run size`
- `npm run build:e2e && npx playwright test --trace off`, or CI on the last commit: all five jobs green.
- A version 3 and a version 4 save open in the new build and run on.
- Pictures of a trench, a ring in work and a ring with a building at altitudes 1.5, 4, 9, 20 and 40, in both qualities.
