# M2b handover (2026-12-26)

This note lets a new session continue without the earlier conversation. Read it first.

## State

- **M2b is complete:** all 21 tasks of [the plan](2026-12-24-m2b-research-people-logistics.md), with the decisions in its [ledger](2026-12-24-m2b-research-people-logistics.ledger.md). [The design](../specs/2026-11-12-m2b-research-people-logistics-design.md) has the rules, and its section 10 the numbers that the balance bot changed.
- **Work branch:** `claude/wonderful-johnson-l48jex`. It holds all work so far: A1, M2b (`claude/nifty-dijkstra-7lqsrc`) and the T1 and A2 documents (`claude/dreamy-planck-swhz2p`).
- **Deploy branch:** `claude/vibrant-goodall-teqhde` still stands at D1 (`d8fb46d`), so the public playtest shows neither A1 nor M2b. A fast-forward to the work branch is possible. The owner decides.
- **Saves:** version 4. Saves of versions 1 to 3 load.

## Open owner requests

| Request | State | Next step |
|---|---|---|
| **T1 Terraforming** | [Design](../specs/2026-12-26-t1-terraforming-design.md) written, not reviewed, **not built** | The owner checks the four points in its section 8 and the proposals in its section 9, which compares it with the finished code. Its own order says "after M2b", and that is now. Then write a plan. |
| **A2 City overhaul** | [Brief](../specs/2026-12-26-a2-city-overhaul-brief.md) only, **not designed, not built** | A design talk with the owner. |

Do not build either before the owner says so. `CLAUDE.md` holds the same table.

## What M2b added, and where it lives

| What | Where |
|---|---|
| 50 research nodes, repeatable nodes, patent and licence numbers | `src/data/research.ts` |
| Points, queue, patents, licences, royalties | `src/sim/research/` |
| One record of a company's modifiers; every system reads it at one place | `src/sim/research/modifiers.ts` |
| Clinic and recreation cover, courses, skill levels | `src/sim/people/{care,training,jobs}.ts` |
| Haul roads, haulers, routes | `src/sim/haul/` |
| Road tool, re-routed and direct belts | `src/sim/build/{roadTool,belts}.ts` |
| Rivals: research, care, training, haulage, power first, one lot at a time | `src/sim/rivals/` |
| Research tab, training, haulage, belt tools, the tool bar | `src/ui/tabs/ResearchTab.tsx`, `src/ui/components/{Training,Haulage,BeltTools}.tsx`, `src/ui/shell/ToolBar.tsx` |
| Haul roads and haulers on the map, tool preview, clicks on the ground | `src/render/world/{haulLayer,toolLayer,picking}.ts`, `src/client/mapTool.ts` |

Two rules are easy to break:

- The modifier cache knows a company's research by its objects. Replace `repeats` and `state.licences`; never change them in place.
- The route caches know a section's roads by the `roadNet` object. Replace it when roads change.

## How to verify

- `npm run check`, `npm run bot`, `npm run build && npm run size`, `xvfb-run -a npm run test:app`, then `npm run test:e2e`.
- The timing tests (`vitest run --project timed`) need a quiet machine. The unit project can run beside the static checks.
- The rival bench (`?scene=rivalBench`) uses every M2b system: labs, a patent race, licences, care, full training centres and 75 haulers. Each budget test runs over it.
- Do not edit `e2e/` while a local Playwright run goes: it loads the spec files as it goes.

## Known limits

- The bot's money target (3 to 5 times the founding value in 60 days) is checked on seed 42, which ends at 4.4. Seeds 7 and 1234 end at 5.3 and 5.6.
- The balance is checked for 60 days only. Prices climb with the colony, and wages do not. At day 150 most goods cost 3 to 4 times their base price, and oxygen and water 6 to 9 times (seeds 42 and 7, five rivals, an idle player). M3's central banks and cycles must take this into account.
- The Haulage block says "You have no haulers yet." and does not say that a rover garage must stand first.
- `RoadLayer` keeps the ribbons of removed roads until the page reloads, a few kB each.

## Next

1. The owner's word on T1 and A2 (above).
2. **M3, Mars and the group:** listed subsidiaries, IPO, takeovers and game over, freight between bodies, the Solar map, currencies, central banks and cycles. It has no design yet. The parent specification, section 15, says when it is done.

## Owner rules

- Work only in this repository, on the session's own branch. No pull request unless the owner asks.
- Never merge a `design/*` branch.
- No model names or ids in commits, code or documents.
- The deploy branch moves only forward, only after green CI, and only with the owner's permission. The D1 handover records a standing permission; a session whose own rules forbid other branches must ask first.
