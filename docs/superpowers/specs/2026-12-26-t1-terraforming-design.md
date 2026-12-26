# T1 design: terraforming (dig, ring, build)

- **Status:** requested by the owner on 2026-12-26. The owner chose the goal (section 1). The other rules are the builder's proposal and wait for the owner's review. **Do not build before that review.**
- **Parent:** [the game design specification](2026-10-27-planetary-mining-operations-design.md), sections 4.4, 4.5 and 9.3.
- **Look:** [A1 design](2026-11-17-a1-art-redo-design.md): its tokens, its kit and its light.
- **Goes with:** [A2 brief: the city overhaul](2026-12-26-a2-city-overhaul-brief.md).
- **Order (proposal):** after M2b is finished. T1 needs M2b's map tools and city buildings.
- **Numbers:** every number is a starting value. The balance bot tunes them.

## 1. Owner decisions (2026-12-26)

| Topic | Decision |
|---|---|
| Wish | A cute and satisfying terraforming mechanism. The reference is a video ad: a man digs a trench along a path, dirt piles up beside it, and the map stays changed. |
| Goal of a dig | Regolith, and new building space for city infrastructure. |
| Documentation | Written down, and flagged in `CLAUDE.md`, so that no later agent misses it. |

"Terraforming" here means that the player shapes the ground. It does not mean air, water or plants. This is the builder's reading of the video.

## 2. Intent

The player draws on the Moon by hand and watches the ground change. The change stays. The dig then feeds the city:

1. The dig gives regolith.
2. A smelter turns regolith into sintered concrete, and an assembly works turns concrete and steel into prefab structures.
3. The ring that gave the regolith is also the plot for a new city building, which needs those prefab structures.

One ring gives about 60 t of regolith. With 15 t of steel that makes about 36 t of prefab structures. Crew quarters need 30 t.

**Why space matters:** a section has 12 build plots. M2b adds six buildings for them, and a section above 60 residents needs a clinic and a recreation centre.

### Goals

- A dig feels good each time: clear shape, dirt, a small bounce at the end.
- A ring makes one new city plot.
- The ground stays changed in the save, for every section and every owner.

### Non-goals

- Enemies, gates, walls and defence. Nothing attacks a base today.
- Plants, air, water and weather.
- Audio. It comes with M7.
- Levelling hills for roads. In 18 sections on 3 seeds, at most 4% of the ground was too steep for a road, so there is little to gain.

### Anti-goals (a failure even if it works)

- A way to make money from digging alone.
- A trench with rough, stepped edges at town altitude. The owner rejected visible pixels on the ground on 2026-11-18.
- A dig that cuts a building off from its hub.

## 3. Approaches

### 3.1 What a dig is for

1. **Regolith and new city plots.** (Chosen by the owner.) Useful and fun. It needs balance work.
2. **Looks only.** Simplest, but the player has no reason to do it twice.
3. **Defence, as in the ad.** It needs enemies first.

### 3.2 How the game stores a dig

1. **A list of strokes on top of the seed terrain.** (The builder's pick.) A save keeps a few points per dig. The mesh samples a smooth shape at any detail.
2. **An editable height grid per section.** It allows free sculpting. But saves grow, and the 10 m road cells are too coarse for a clean edge.
3. **Fixed dig sites from the seed.** Cheapest. But the player no longer draws, and the drawing is the fun part.

## 4. What the player does

- **Dig** starts from the section panel, beside "Edit roads". It uses the same tool bar, preview, cost line and right-click cancel.
- Hold the left button and draw on your own section. The line shows its cost, its regolith and its time. Confirm to start.
- The line is red where a dig is not allowed, and the tool bar gives the reason.
- A line that ends near its start closes to a ring. The preview then shows the new plot in the middle.
- A small crew comes from the hub. The trench opens behind them, with dirt piles along the edge and a little dust.
- When a ring closes, the ground inside rises, goes flat with one small bounce, and shows the brass corner marks of a free plot.
- **Fill in:** click a trench to close it again. The game refuses while a building stands on its plot.

## 5. Rules

| Rule | Starting value |
|---|---|
| Trench | 0.4 units wide (16 m), 0.15 units deep (6 m) |
| Cost of a dig | LM 400 a unit of length |
| Regolith | 10 t a unit of length, to the section's depot |
| Time | 10 game minutes a unit: a 2-unit trench takes 20 real seconds at 1× |
| Ring | Room inside for a circle of radius 0.75 units; at least 2.2 units between its middle and every other plot |
| Levelling a ring | LM 5,000 more, 30 game minutes |
| New plots | At most 4 a section |
| Trench length | At most 60 units a section |
| Fill in | LM 200 a unit; takes back 10 t of regolith a unit from the depot |

- **City plot:** a new plot kind. It takes crew quarters, habitat dome, arcology, clinic, recreation centre, training centre, warehouse, rover garage and solar array. It does not take factories, extraction or labs.
- **Not allowed:** outside your own section, beyond the reach of the road grid, across another trench, or on a building, a road, a plot or a deposit.
- **Money:** at the base price of LM 15 a tonne, a unit of trench gives regolith worth LM 150 and costs LM 400. Regolith must pass LM 40 a tonne before a dig pays for itself. The cost goes on the books as land, as roads do.
- **Storage:** the depot takes the regolith even above its cap. Goods never vanish.
- **Staff:** a dig needs no job slots, the same as construction. The crew on the map is picture only.
- **Roads:** a new road goes round a trench. The road to a city plot crosses its ring on a flat bridge.
- **Owner change:** digs and city plots stay with the section.
- **Rivals:** the dig command works for every company. The rival AI does not use it in this version. The owner log says that rivals follow the same rules, so the owner must confirm this gap.

## 6. Constraints for the plan

- **The world is shared.** `worldOf` caches one world per seed, and every game on that seed uses it. A dig must never change `world.plots` or `world.terrain`. Digs and city plots live in the game state.
- **Plot lookups.** About 13 places in `src/sim` read the world's plots directly. Each one needs to know the city plots too.
- **Terrain copies.** The simulation, the renderer and each chunk worker build their own terrain from the seed. The picture needs the seed terrain plus the digs. The simulation only needs the dug cells as not passable.
- **Road grid cache.** `gridCache` knows a grid by world and section. It must also notice a new dig.
- **Ground chunks.** Built chunks stay in a cache. A dig must rebuild the chunks that it touches, and keep the old ones on screen until the new ones are ready.
- **Ground detail.** At altitude 9 a ground cell is about 0.15 units, so a trench is under 3 cells wide. Chunks with a dig need finer cells there, or the edge steps.
- **Saves:** `SAVE_VERSION` goes from 4 to 5. The migration adds an empty list of digs.
- **Determinism and books:** no random numbers. `checkInvariants` stays empty after every step, half-done digs included.
- **Commands are a trust boundary.** The simulation checks the number of points, their values and the section. It does not trust the preview.
- **Reduced motion:** no dust and no bounce.
- **Budgets:** section 13.5 of the parent specification.

## 7. Tests

- Unit: cost, regolith and time of a line; a ring makes one plot; each "not allowed" case; the plot and length limits; fill in and its refusal; owner change.
- Property: books and goods stay whole through dig, half dig, fill in and demolish.
- Save: a version 4 save loads. A game saved in the middle of a dig goes on with the same hash.
- Balance bot: digging alone never raises company value.
- End-to-end, both windows: draw a trench; draw a ring and build crew quarters on it; fill in a trench.

## 8. For the owner to check

1. City plots take homes, care, training, storage, garages and solar arrays only. Factories stay on the 12 build plots.
2. Rivals do not dig in this version.
3. At most 4 new plots a section.
4. T1 comes after M2b.
