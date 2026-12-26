# A2 brief: the city overhaul

- **Status:** requested by the owner on 2026-12-26. **Not designed yet. Do not build from this file.** The next step is a design talk with the owner, then a design document that replaces this brief.
- **The owner's words:** "need to overhaul the cities to look better."
- **Parent:** [the game design specification](2026-10-27-planetary-mining-operations-design.md), sections 4.4 and 9.6.
- **Look today:** [A1 design](2026-11-17-a1-art-redo-design.md).
- **Goes with:** [T1 design: terraforming](2026-12-26-t1-terraforming-design.md). T1 adds up to 4 city plots a section. Settle where a city grows before you build the T1 plots.

## 1. What a city looks like today

Checked on 2026-12-26 at town altitude (9 units), at 05:30 and at 14:01, in the demo scene on seed 42, High graphics.

- A city reads as single buildings on empty ground, joined by long roads. It does not read as a town.
- **The buildings stand far apart.** A section has about 20 plots, spread at random over a disk 20 units wide. On seed 42, a plot is 2.95 units (118 m) from its nearest neighbour on average. The rule asks for at least 2.2 units (88 m).
- **The buildings are small.** A model is at most 0.9 units (36 m) wide. If every one of 24 plots had a building, they would cover about 5% of the disk.
- **Nothing fills the gaps.** No side streets, yards, walls, pipes, parked rovers or small sheds.
- **Belts cross the town in straight lines** from each building to the hub, over roads and open ground.
- **At night only the street lamps read.** The buildings are dark blocks with few lit windows, and the ground between them is black.
- **A higher level hardly shows.** Each level only makes the model 5% taller.

These points are what the builder saw. The owner has not said yet which of them matter.

## 2. Open questions for the owner

1. What bothers the owner most when they look at a city?
2. Is this a change of looks only, or may plots move closer together? Closer plots change the world of a seed, so old saves need care.

## 3. Limits that already apply

- A1's palette, kit and light. Ore colours mark finds only.
- Budgets of the parent specification, section 13.5: under 300 draw calls and 3 million triangles at bird's-eye.
- The simulation does not change for a change of looks.
- Reduced motion, and text contrast on the map labels.
