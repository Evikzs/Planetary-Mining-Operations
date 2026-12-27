# T1 design: terraforming (dig, ring, build)

- **Status:** requested by the owner on 2026-12-26. **Approved by the owner on 2026-12-27**, with the answers in section 8 and the proposals in section 9. In build.
- **Checked:** against the finished M2b on 2026-12-26. Section 6 has the corrected facts. Section 9 has the gaps, each with its approved rule.
- **Parent:** [the game design specification](2026-10-27-planetary-mining-operations-design.md), sections 4.4, 4.5 and 9.3.
- **Look:** [A1 design](2026-11-17-a1-art-redo-design.md): its tokens, its kit and its light.
- **Goes with:** [A2 brief: the city overhaul](2026-12-26-a2-city-overhaul-brief.md).
- **Order:** after M2b. T1 needs M2b's map tools and city buildings.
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
| Cost of a dig | LM 250 a unit of length, plus the market price of its 10 t of regolith (together LM 400 at the start) |
| Regolith | 10 t a unit of length, to the section's depot |
| Time | 10 game minutes a unit: a 2-unit trench takes 20 real seconds at 1× |
| Ring | Room inside for a circle of radius 0.75 units; at least 2.2 units between its middle and every other plot |
| Levelling a ring | LM 5,000 more, 30 game minutes |
| New plots | At most 4 a section |
| Trench length | At most 60 units a section |
| Fill in | LM 200 a unit; takes back 10 t of regolith a unit from the depot |

- **City plot:** a new plot kind. It takes crew quarters, habitat dome, arcology, clinic, recreation centre, training centre, warehouse, rover garage and solar array. It does not take factories, extraction or labs.
- **Not allowed:** outside your own section, beyond the reach of the road grid, on ground steeper than 0.35, across another trench, or on a building, a road, a plot or a deposit. A dig may pass under a belt.
- **A closed line that is too small, or too near a plot,** is a trench without a plot. The tool bar says why before the player confirms.
- **Money:** the player pays the market price for the regolith and LM 250 a unit on top, so a dig never pays for itself. The books take the regolith as goods at that price and the LM 250 as land. Fill-in writes that land value off.
- **Storage:** the depot takes the regolith even above its cap. Goods never vanish.
- **Staff:** a dig needs no job slots, the same as construction. The crew on the map is picture only.
- **Roads:** every road crosses a trench on a flat bridge. One distance holds for haul roads and rings: a haul road bends round a ring at that distance, and no ring comes nearer to a haul road.
- **Mouse:** while the dig tool is in hand, the left button draws. W A S D and the wheel move the map, and the right button turns it.
- **Owner change:** digs and city plots stay with the section.
- **Rivals:** the dig command works for every company. The rival AI does not use it in this version. The owner confirmed this gap on 2026-12-27.

## 6. Constraints for the plan

- **The world is shared.** `worldOf` caches one world per seed, and every game on that seed uses it. A dig must never change `world.plots` or `world.terrain`. Digs and city plots live in the game state.
- **Plot lookups.** 22 functions in `src/sim` read the world's plots directly. Eight of them need to know the city plots too. Four throw an error on a plot that the world does not have: `plotRoute`, `tripGeometry`, `removeRoad` and `links` of the rivals. Four leave it out: `build`, `buildSectionGrid`, `haulPoints` and `buildWorldView`. The page finds each plot in the world view, so it gets them from `buildWorldView`. If factories may stand on a city plot too, `beltPath` is the ninth.
- **City plot ids.** The id of a world plot is its index in `world.plots`. A city plot needs an id that no world plot has and that no later dig gets again. `PlotLayer.setWorld` must notice a new id: today it compares the number of plots and the taken ones.
- **Terrain copies.** The simulation, the renderer and each chunk worker build their own terrain from the seed. The picture needs the seed terrain plus the digs. The simulation keeps the seed terrain: roads cross a trench on a bridge.
- **Road grid cache.** `gridCache` knows a grid by world and section. It must also notice a new city plot.
- **Ground chunks.** They stay as they are: no chunk is built again for a dig. The trench is a mesh of its own, in a hole that the stencil buffer cuts into the drawn ground. A test in a throwaway copy on 2026-12-27 showed a clean hole at altitudes 1.5 to 57, in both graphics qualities.
- **Ground detail.** A ground cell is 0.08 units at altitude 9 and 0.15 units at altitudes 15 to 20. So a trench would be 5 cells wide, then under 3, and its edge would step. Its own mesh has cells of 0.05 units or less across the walls at every altitude.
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

## 8. The owner's answers (2026-12-27)

The owner approved all of these, and the proposals of section 9 with them:

1. City plots take homes, care, training, storage, garages and solar arrays only. Factories stay on the 12 build plots.
2. Rivals do not dig in this version.
3. At most 4 new plots a section.
4. T1 starts now, after M2b.
5. A unit of trench costs LM 250 plus the market price of its 10 t of regolith.
6. Every road crosses a trench on a flat bridge.

## 9. Check against the finished M2b (2026-12-26)

### What holds

- **Room.** On seeds 42, 7 and 1234, each of the 60 sections has room for 12 rings or more, with every plot built and joined to the hub. On average the nearest lies 2.3 units from the hub and the fourth 4.2 units. So "at most 4 a section" is a choice for the balance, not a limit of the ground.
- **Price at the start.** With five rivals, regolith cost LM 13 to LM 38 a tonne in the first 60 days on the same seeds. It stayed below LM 40.
- **Sums.** A ring gives 59.7 t of regolith. That makes 44.8 t of concrete and, with 14.9 t of steel, 35.8 t of prefab structures.
- **Tools.** The tool bar, the preview, the cost line and the right-click of M2b take a third tool as they are. Roads already go on the books as land.

### Gaps, each with its approved rule

| Gap | Rule |
|---|---|
| **Digging makes money.** First, own goods enter the books at no cost, so with the whole price booked as land each sale of regolith is pure profit. The 60 units of one section raised net assets by LM 6,200 to LM 7,100 at the start and by LM 13,800 to LM 18,000 at day 110. Second, prices climb with the colony: regolith was above LM 40 in 22% to 35% of the hours of a 150-day game. Both break the first anti-goal. | A unit costs LM 250 plus the market price of its 10 t of regolith, which is LM 400 at the start. The books take the regolith at that price and the LM 250 as land. The same digs then lowered net assets each time: by LM 1,700 at the start and by LM 3,900 to LM 15,000 at day 110. |
| **A filled trench stays on the books** as land. | Fill-in writes its land value off. |
| **A trench can cut off a free plot,** because a new road goes round it. | One rule for every road: it crosses any trench on a flat bridge. In the picture this costs little: roads, belts, buses and haulers keep to the height of the seed ground. Only the ground, the buildings and the walkers follow the dig. |
| **A haul road may pass 0.7 units from the middle of a plot,** and the smallest ring reaches out to 1.15 units. The line comes from the plots each time it is read, so a new plot beside it would also move a road that has haulers on it. | One distance for both rules: a haul road bends round a ring at that distance, and no ring comes nearer to a haul road. |
| **Belts are not in the "not allowed" list.** | A dig may pass under a belt. |
| **The left button moves the map today.** | While the dig tool is in hand, the left button draws. W A S D and the wheel move the map, and the right button turns it. The view of Sol takes the pointer from the camera in the same way. |
| **No limit for steep ground.** | The limit for roads: a slope of 0.35. |
| **A closed line that is too near a plot, or too small, has no rule.** | It is a trench without a plot, and the tool bar says why before the player confirms. |
