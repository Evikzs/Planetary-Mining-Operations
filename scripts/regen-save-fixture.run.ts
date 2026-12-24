import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { applyCommand, createGame, step } from '../src/sim/engine';
import { SAVE_VERSION } from '../src/save/migrations';
import { toSaveFile } from '../src/save/saveFile';
import { worldOf } from '../src/sim/world/luna';
import type { Command } from '../src/sim/commands';

/**
 * Writes a fixture of the current save version: 30 game hours of play beside the rivals. Run it
 * before a change to the state's shape, so that the next version has an old save to load.
 */
it('writes a save fixture of the current version', () => {
  const s = createGame(42);
  const send = (cmd: Command) => {
    const r = applyCommand(s, cmd);
    if (!r.ok) throw new Error(`${cmd.t}: ${r.error}`);
  };
  send({ t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  const world = worldOf(s);
  const plots = world.plots.filter(
    (p) => p.sectionId === world.foundingSectionId && !s.buildings.some((b) => b.plotId === p.id),
  );
  const deposit = (good: string) => plots.find((p) => p.deposit?.goodId === good)!.id;
  send({ t: 'build', plotId: deposit('ilmenite'), type: 'mine' });
  send({ t: 'build', plotId: deposit('polarVolatiles'), type: 'iceDrill' });
  send({ t: 'build', plotId: plots.find((p) => p.kind === 'build')!.id, type: 'crewQuarters' });
  send({ t: 'takeLoan', amountCents: 3_000_000, months: 3 });
  send({
    t: 'placeOrder',
    goodId: 'glass',
    side: 'sell',
    kind: 'limit',
    qtyKg: 5000,
    limitCents: 90_000_000,
    sectionId: world.foundingSectionId,
  });
  for (let i = 0; i < 30 * 60; i++) step(s, { mode: 'fine' });
  writeFileSync(
    `tests/fixtures/saves/v${SAVE_VERSION}-rivals.json`,
    `${JSON.stringify(toSaveFile(s, 0))}\n`,
  );
});
