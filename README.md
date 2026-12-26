# Planetary Mining Operations

A desktop game about a mining conglomerate. You start with one section of the Moon. You win rights at auction, complete contracts and trade in a deep, real-world economy. You expand to other planets, other star systems and the galaxy.

- A desktop game for mouse and keyboard. The end goal is a release on Steam.
- Status: the Moon slice (milestone M1), the economy core (M2a, M2b), the desktop conversion (D1) and the art redo (A1) are playable. Five AI rivals share the Moon with you: you bid against them for land, race them for patents, borrow, trade shares and read your books. Next, M3: Mars and the group. Two requests of the owner wait for a decision: [terraforming](docs/superpowers/specs/2026-12-26-t1-terraforming-design.md) and [better-looking cities](docs/superpowers/specs/2026-12-26-a2-city-overhaul-brief.md).
- The look (A1): Fable's design language. A sun that follows the game clock, so settlements light up at dusk; one low-poly kit for every building, bus and worker; a quiet HUD of survey notes. The [design shell](https://github.com/Evikzs/Planetary-Mining-Operations/tree/design/fable-shell) is the reference.

## Play

**Desktop app:** build it from this repository (see Develop): `npm run app` starts it, and `npm run package` makes an app folder for your system in `release/`.

**Playtest in a browser:** **https://evikzs.github.io/Planetary-Mining-Operations/**

The game needs WebGL 2 and a window of at least 1280 × 720. In a browser, use the latest desktop Chrome, Edge or Firefox. The desktop app keeps its saves as files in its user-data folder; the browser keeps them in the browser. The game saves itself every 30 seconds, after each action and when you close it. Settings has five save slots and an export code that moves a game between the app, a browser and another computer. Settings also has Graphics: Auto, High (glow, soft shadows, smoother edges) and Low. Auto picks Low when the game draws without a graphics card.

## Time

- At 1×, a game hour takes a real minute. Pause and pick 1×, 2×, 4× or 8× beside the date in the top bar.
- You can give orders while the game is paused.
- A saved game opens paused.
- "Run the world while closed" (Settings) lets a game that was running when you closed it catch up when you return: up to 8 hours of time away, with your own work at half rate.

## Controls

| Action                                  | Mouse and keys                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Pause or resume                         | `Space`, or the Pause button                                                                        |
| Speed 1×, 2×, 4×, 8×                    | `1` to `4`, or the speed buttons                                                                    |
| Pan                                     | Left-drag, or `W` `A` `S` `D`                                                                       |
| Turn                                    | Right-drag, or `Q` and `E`                                                                          |
| Zoom                                    | Mouse wheel, or `+` and `-`; down to street level                                                   |
| Lock north                              | `N`, or click the compass                                                                           |
| Change the view                         | The depth gauge on the left: System, Orbit, Region, Town, Street                                    |
| The view of Sol                         | Keep zooming out past high orbit, or click Sol at the top left                                      |
| Select a plot, building, bus or section | Click it; a world in the view of Sol too                                                            |
| Let go of the selection, cancel         | Right-click the map; with a road or belt tool, it takes the last click back                         |
| Open a tab                              | `B` Build, `P` People, `R` Research, `T` Trade, `F` Finance, `C` Contracts, `K` Codex, `O` Settings |
| Close a panel                           | `Esc`, or the close button                                                                          |

Hover over a control to see what it does and its key. Settings lists every key, and "Interface size" scales the interface from 80% to 150%.

## Rivals

Five rival companies mine, refine, trade, bid and borrow under the same rules as you. Each has its own temper: some dig carefully, some borrow hard, one buys shares in the others. The ownership map and its legend show who holds which section. A rival that cannot pay its debts goes bankrupt. Its sections go to auction, and a new company takes its place two game days later. Their news shows in the shift log at the bottom right.

## Auctions

New land is sold at auction, in the Build tab under "Land and auctions".

- Select an unowned section and open a lot for LM 2,000. The Lunar Authority also opens one every 12 game hours.
- Bids start at the LM 30,000 reserve. A bid counts for its amount times a reputation bonus.
- A lot runs 3 game hours. A bid in the last 30 game minutes adds 30 more, up to 10 game hours.
- Set "Bid for me up to" and the game bids the minimum for you, up to that ceiling, also while you are away.
- The winner pays at the close, from cash or the credit line.

## Finance

The Finance tab (`F`) holds the company's money.

- **Statements:** the income statement, the balance sheet and the cash flow for this month, and for each month that has closed. The books close at the end of each game month.
- **Ratios and rating:** lenders grade the company from AAA to D at each close. The grade sets the loan rate and the credit line.
- **Loans and credit:** loans of 3, 6 or 12 months, and a credit line to draw and repay at any time.
- **Shares:** your company is listed. Set a dividend, issue up to 20% more shares a month, or buy shares back. Buy and sell rivals' shares; a holder of 20% or more is named in the news.

## Research

The Research tab (`R`) shows 50 nodes in six branches. A finished node works at once for the whole company.

- Build a research lab. Its scientists make points for the node in work. Queue up to five more nodes.
- Some nodes can be patented. The first company to finish one holds the patent for two game years. Nobody else can research that node, but anyone can buy a licence: a price at once, then a royalty on the first day of each month.
- A company that cannot pay a royalty loses the licence and owes nothing.
- Finish a branch, and you can raise its main effect again and again, at a higher price each time.

## People

- Six skills: miner, technician, engineer, scientist, pilot and crew. Crew has no work until ships arrive.
- A section with more than 60 people needs a clinic and a recreation centre, or morale falls.
- A training centre raises a worker's level or teaches another skill. Choose workers in the People tab, or retrain a number of one skill to another.

## Haulage, roads and belts

- Build a haul road between two neighbouring sections that you own, in the Build tab under "Haulage". Buy hauler rovers in a rover garage; each needs a pilot on every shift. Hauler drones need research, but no road.
- A route sets the good, the two sections and a rule: keep a stock at the far end, or send what is above a stock at the near end.
- "Edit roads" in a section's panel adds roads and takes them away.
- A building's panel leads its belt past up to four points, and puts up a belt straight to a building that takes its goods.

## Develop

You need Node 22.12 or later.

| Command            | What it does                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `npm install`      | Installs the pinned dependency versions, Electron included.                                                                           |
| `npm run dev`      | Runs the game in a browser at http://localhost:5173 and reloads on change.                                                            |
| `npm run app`      | Builds the game and starts the desktop app.                                                                                           |
| `npm run package`  | Builds an unpacked desktop app folder for this system in `release/`.                                                                  |
| `npm run check`    | Typecheck, lint and the unit tests.                                                                                                   |
| `npm run test:e2e` | Playwright tests in two desktop windows, 1920 × 1080 and 1280 × 720. Install the browser once with `npx playwright install chromium`. |
| `npm run test:app` | The desktop app's smoke test. On Linux without a display, run it under `xvfb-run -a`.                                                 |
| `npm run bot`      | The balance bot plays the first 60 game days and checks the pacing targets.                                                           |
| `npm run build`    | The production web build in `dist/`. `npm run size` then checks the JavaScript budget.                                                |

To work on the desktop app with hot reload, run `npm run dev` in one terminal and this in another:

```bash
PMO_DEV_URL=http://localhost:5173 npx electron .
```

Development builds read these URL flags: `?seed=42`, `?timescale=60` (1 to 600), `?freeze=1` (start paused), `?scene=demo`, `?scene=bench` or `?scene=rivalBench` (six companies and 10,000 workers), `?graphics=high` or `?graphics=low`, and `?nowebgl=1`.

## Branches

- `design/*` branches (now `design/fable-shell`) are design references only. Never merge them into another branch. When you merge branches, always leave them out.
- Other work branches merge as usual.

## Documentation

- [Game design specification](docs/superpowers/specs/2026-10-27-planetary-mining-operations-design.md)
- [D1 design: the desktop conversion](docs/superpowers/specs/2026-11-12-d1-desktop-conversion-design.md), its [plan](docs/superpowers/plans/2026-11-12-d1-desktop-conversion.md) and [handover](docs/superpowers/plans/2026-11-12-d1-handover.md)
- [A1 design: the art redo](docs/superpowers/specs/2026-11-17-a1-art-redo-design.md)
- [M2b design: research, people and logistics](docs/superpowers/specs/2026-11-12-m2b-research-people-logistics-design.md), its [plan](docs/superpowers/plans/2026-12-24-m2b-research-people-logistics.md), [handover](docs/superpowers/plans/2026-12-24-m2b-handover.md) and [ledger](docs/superpowers/plans/2026-12-24-m2b-research-people-logistics.ledger.md)
- [T1 design: terraforming](docs/superpowers/specs/2026-12-26-t1-terraforming-design.md) (requested, not built)
- [A2 brief: the city overhaul](docs/superpowers/specs/2026-12-26-a2-city-overhaul-brief.md) (requested, not designed)
- [M0–M1 implementation plan](docs/superpowers/plans/2026-10-27-m0-m1-foundations-moon-slice.md)
- [M2a implementation plan](docs/superpowers/plans/2026-11-05-m2a-economy-core.md), with its [handover](docs/superpowers/plans/2026-11-05-m2a-handover.md) and [ledger](docs/superpowers/plans/2026-11-05-m2a-economy-core.ledger.md)
