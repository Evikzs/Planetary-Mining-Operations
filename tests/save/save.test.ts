import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { makeRivalBenchState } from '../../bot/scenes';
import { applyCommand, createGame, step } from '../../src/sim/engine';
import { hashState } from '../../src/sim/hash';
import { decodeExportCode, encodeExportCode } from '../../src/save/exportCode';
import { migrate, type Migrations } from '../../src/save/migrations';
import { computeChecksum, fromSaveFile, toSaveFile } from '../../src/save/saveFile';
import { deserializeState, serializeState } from '../../src/save/serialize';
import { createIdbSaveStore } from '../../src/save/slots';
import type { SaveFile } from '../../src/save/types';
import fixture from '../fixtures/saves/v1-founding.json';
import v2fixture from '../fixtures/saves/v2-founding.json';
import v3fixture from '../fixtures/saves/v3-rivals.json';
import v4fixture from '../fixtures/saves/v4-rivals.json';
import { SKILLS } from '../../src/data/buildings';
import { freshResearch } from '../../src/sim/research/state';
import { checkInvariants } from '../../src/sim/invariants';
import { hubDir, sectionState } from '../../src/sim/build/sections';
import type { Command } from '../../src/sim/commands';
import { PLAYER } from '../../src/sim/companies';
import { openBooks } from '../../src/sim/finance/books';
import { listCompany } from '../../src/sim/finance/shares';
import { bankrupt } from '../../src/sim/rivals/solvency';
import type { Building } from '../../src/sim/state';
import { worldOf } from '../../src/sim/world/luna';
import { localToDir, tangentBasis } from '../../src/shared/vec3';
import { ringAt } from '../helpers/digs';
import { founded, haulRoad, HOME, place, run, staff, takeSection } from '../helpers/game';

function foundedState(ticks = 200) {
  const s = createGame(42, { rivals: false });
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  for (let i = 0; i < ticks; i++) step(s, { mode: 'fine' });
  return s;
}

let dbCounter = 0;
const freshDbName = () => `pmo-test-${dbCounter++}`;

describe('save files', () => {
  it('round-trips a state', () => {
    const s = foundedState();
    const back = deserializeState(JSON.parse(JSON.stringify(serializeState(s))));
    expect(hashState(back)).toBe(hashState(s));
  });

  it('a save round trip without trip geometry keeps the state hash', () => {
    const s = makeRivalBenchState(1);
    for (let i = 0; i < 60; i++) step(s, { mode: 'fine' }); // buses on the road
    const saved = JSON.parse(JSON.stringify(serializeState(s))) as {
      trips: Record<string, unknown>[];
      belts: Record<string, unknown>[];
      sections: { roadNet: { polylines: Record<string, unknown>[] } }[];
    };
    expect(saved.trips.length).toBeGreaterThan(0);
    expect(saved.trips.every((t) => !('points' in t) && !('cum' in t))).toBe(true);
    expect(saved.belts.every((b) => !('points' in b))).toBe(true);
    const lines = saved.sections.flatMap((x) => x.roadNet.polylines);
    expect(lines.every((l) => !('points' in l))).toBe(true);
    expect(hashState(deserializeState(saved))).toBe(hashState(s));
  }, 60_000);

  it('a save in mid-dig goes on with the same hash', () => {
    const s = founded();
    expect(applyCommand(s, { t: 'dig', sectionId: HOME, points: ringAt(s) })).toEqual({ ok: true });
    for (let i = 0; i < 25; i++) step(s, { mode: 'fine' });
    const res = fromSaveFile(JSON.parse(JSON.stringify(toSaveFile(s, 0))));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.digs[0]!.minutes).toBe(25);
    expect(hashState(res.state)).toBe(hashState(s));
    for (let i = 0; i < 200; i++) {
      step(s, { mode: 'fine' });
      step(res.state, { mode: 'fine' });
    }
    expect(s.digs[0]!.minutes).toBe(s.digs[0]!.workMinutes);
    expect(hashState(res.state)).toBe(hashState(s));
  });

  it('a save in mid-haul, mid-course and mid-belt goes on with the same hash', () => {
    const s = founded();
    const next = takeSection(s);
    haulRoad(s, HOME, next);
    for (let i = 0; i < 3; i++) staff(s, place(s, 'solarArray'));
    const [mine, smelter, centre] = (['mine', 'smelter', 'trainingCentre'] as const).map((type) =>
      place(s, type),
    ) as [Building, Building, Building];
    Object.assign(sectionState(s, HOME)!.depot, { machinery: 20_000, steel: 90_000 });
    openBooks(s, PLAYER);
    const garage = s.buildings.find((b) => b.type === 'roverGarage')!;
    const send = (cmd: Command) => expect(applyCommand(s, cmd)).toEqual({ ok: true });
    send({ t: 'buyHauler', garageId: garage.id, kind: 'rover' });
    for (const b of [mine, smelter, centre, garage]) staff(s, b);
    const pupil = s.people.job.indexOf(mine.id);
    const hub = hubDir(s, HOME);
    const way = localToDir(hub, tangentBasis(hub), -5, 6, worldOf(s).radius);
    send({ t: 'train', workerIds: [s.people.id[pupil]!], to: 'level' });
    send({ t: 'rerouteBelt', beltId: mine.beltId!, waypoints: [way] });
    send({ t: 'buildDirectBelt', buildingId: mine.id, targetId: smelter.id });
    const rule = { kind: 'above', kg: 0 } as const;
    send({ t: 'setRoute', routeId: null, goodId: 'steel', from: HOME, to: next, rule });
    const [hauler, route] = [s.haulers[0]!, s.haulRoutes[0]!];
    send({ t: 'assignHauler', haulerId: hauler.id, routeId: route.id });
    mine.output = { ilmenite: 9000 };
    openBooks(s, PLAYER);
    run(s, 7);

    // Everything is under way.
    expect(hauler.run).toMatchObject({ goodId: 'steel' });
    expect(s.training[0]).toMatchObject({ centreId: centre.id });
    const [direct, depotBelt] = [s.belts.at(-1)!, s.belts.find((b) => b.id === mine.beltId)!];
    expect(direct.out.batches.length).toBeGreaterThan(3);
    expect(depotBelt.out.batches.length).toBeGreaterThan(3);
    const saved = JSON.parse(JSON.stringify(toSaveFile(s, 0))) as SaveFile;
    const loaded = fromSaveFile(saved);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(hashState(loaded.state)).toBe(hashState(s));
    for (const game of [s, loaded.state]) {
      run(game, 53 - (game.tick % 60) + 60);
      while (game.tick % 60 > 0) run(game, 1);
      run(game, 40, 'coarse');
      run(game, 200);
      expect(checkInvariants(game)).toEqual([]);
    }
    expect(hashState(loaded.state)).toBe(hashState(s));
  });

  it('loads the cost of a road from home once, on the home section', () => {
    const s = founded();
    const next = takeSection(s);
    sectionState(s, HOME)!.depot.sinteredConcrete = 90_000;
    openBooks(s, PLAYER);
    expect(applyCommand(s, { t: 'buildHaulRoad', from: HOME, to: next })).toEqual({ ok: true });
    const spent = sectionState(s, HOME)!.landCents;
    expect(spent).toBeGreaterThan(0);
    const back = deserializeState(JSON.parse(JSON.stringify(serializeState(s))));
    expect(back.sections.map((x) => x.landCents)).toEqual([spent, 0]);
    expect(hashState(back)).toBe(hashState(s));
  });

  it('keeps a bankrupt rival off the share market', () => {
    const s = createGame(42);
    applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
    bankrupt(s, 1, []);
    const reload = () => deserializeState(JSON.parse(JSON.stringify(serializeState(s))));
    expect(hashState(reload())).toBe(hashState(s));
    // Earlier builds listed it again on every load, and the player could buy its shares.
    listCompany(s, 1);
    s.holdings.push({ holder: PLAYER, companyId: 1, shares: 100, costCents: 0 });
    const healed = reload();
    expect(healed.listings.map((l) => l.companyId)).not.toContain(1);
    expect(healed.holdings).toEqual([]);
    expect(checkInvariants(healed)).toEqual([]);
  });

  it('round-trips through a save file', () => {
    const s = foundedState();
    const res = fromSaveFile(JSON.parse(JSON.stringify(toSaveFile(s, 1234))));
    expect(res.ok && hashState(res.state)).toBe(hashState(s));
    expect(res.ok && res.savedAtRealMs).toBe(1234);
  });

  it('rejects a tampered checksum, a newer version and a wrong shape', () => {
    const file = toSaveFile(foundedState(), 1);
    expect(fromSaveFile({ ...file, tick: file.tick + 1 })).toEqual({
      ok: false,
      error: 'BAD_CHECKSUM',
    });
    expect(fromSaveFile({ ...file, version: 99 })).toEqual({ ok: false, error: 'TOO_NEW' });
    expect(fromSaveFile({ hello: 1 })).toEqual({ ok: false, error: 'BAD_FORMAT' });
    expect(fromSaveFile('{"format":"pmo-save",')).toEqual({ ok: false, error: 'BAD_FORMAT' });
  });

  it('rejects a state with missing fields', () => {
    const file = toSaveFile(foundedState(), 1);
    const broken = { ...(file.state as Record<string, unknown>) };
    delete broken.tick;
    const signed = { ...file, state: broken };
    signed.checksum = computeChecksum(signed);
    expect(fromSaveFile(signed)).toEqual({
      ok: false,
      error: 'INVALID_STATE',
    });
  });

  it('migrate applies steps in order', () => {
    const file: SaveFile = { ...toSaveFile(foundedState(1), 1), version: 1 };
    const registry: Migrations = {
      1: (s) => ({ ...s, a: 1 }),
      2: (s) => ({ ...s, b: 2 }),
    };
    const out = migrate(file, registry, 3);
    expect(out.version).toBe(3);
    expect(out.state).toMatchObject({ a: 1, b: 2 });
  });

  it('loads the v1 fixture', () => {
    expect(fromSaveFile(fixture).ok).toBe(true);
  });

  it('migrates a v2 save to the current version', () => {
    const res = fromSaveFile(v2fixture);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const s = res.state;
    expect(s.companies[0]).toMatchObject({
      id: 0,
      name: 'Selene Rock Co',
      kind: 'player',
      companionId: 'veteran',
      reputation: { group: 20, luna: 20 },
    });
    expect(s.ledger.balances['co:0']).toBeGreaterThan(0);
    expect('player' in s.ledger.balances).toBe(false);
    expect(s.sections[0]!.owner).toBe(0);
    for (let i = 0; i < 200; i++) step(s, { mode: 'fine' });
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a v2 save keeps its cash, its orders and its contracts', () => {
    const old = structuredClone(v2fixture) as unknown as SaveFile;
    const state = old.state as Record<string, unknown> & {
      nextId: number;
      ledger: { balances: Record<string, number> };
    };
    const cash = state.ledger.balances.player!;
    const order = {
      id: state.nextId++,
      goodId: 'glass',
      side: 'sell',
      kind: 'limit',
      qtyKg: 1000,
      filledKg: 0,
      limitCents: 9_999_999,
      sectionId: 56,
      escrowKg: 1000,
      escrowCents: 0,
      placedTick: 100,
    };
    const contract = (status: string, type: string) => ({
      id: state.nextId++,
      type,
      issuer: 'Lunar Authority',
      status,
      offeredTick: 0,
      deadlineTick: 100_000,
      hours: 100,
      rewardCents: 100_000,
      repGain: 3,
      repLoss: 5,
      stages: [{ kind: 'deliver', needKg: { ilmenite: 10_000 }, doneKg: {} }],
      stageIndex: 0,
      plotId: null,
      asset: null,
    });
    state.orders = [order];
    state.contracts = [
      contract('active', 'oreDelivery'),
      contract('offered', 'oreDelivery'),
      contract('offered', 'infrastructure'),
    ];
    old.checksum = computeChecksum(old);
    const res = fromSaveFile(old);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const s = res.state;
    expect(s.ledger.balances['co:0']).toBe(cash);
    expect(s.orders).toEqual([{ ...order, companyId: 0 }]);
    expect(s.contracts.map((c) => [c.status, c.holder, c.tenderTo])).toEqual([
      ['active', 0, null],
      ['offered', null, null],
      ['offered', null, 0],
    ]);
  });

  it('a version 4 save loads as version 5, without digs', () => {
    expect(v4fixture.version).toBe(4);
    const res = fromSaveFile(v4fixture);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const s = res.state;
    expect(s.digs).toEqual([]);
    expect(toSaveFile(s, 0).version).toBe(5);
    expect(s.companies).toHaveLength(6);
    expect(checkInvariants(s)).toEqual([]);
    for (let i = 0; i < 1440; i++) step(s, { mode: 'fine' });
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a version 3 save loads', () => {
    const res = fromSaveFile(v3fixture);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const s = res.state;
    for (const list of [s.patents, s.licences, s.training, s.haulRoads, s.haulRoutes, s.haulers]) {
      expect(list).toEqual([]);
    }
    expect(s.companies).toHaveLength(6);
    for (const c of s.companies) {
      expect(c.research).toEqual(freshResearch());
      expect(Object.keys(c.wageLevel)).toEqual(SKILLS);
    }
    for (const x of s.sections) expect(x.needsMet).toMatchObject({ medical: 1, recreation: 1 });
    // Workers keep the skill and the level they had.
    const skills = new Set(s.people.skill.subarray(0, s.people.count));
    expect([...skills].sort()).toEqual([0, 1, 2]);
    expect(new Set(s.people.level.subarray(0, s.people.count))).toEqual(new Set([1]));
    expect(checkInvariants(s)).toEqual([]);
    for (let i = 0; i < 1440; i++) step(s, { mode: 'fine' });
    expect(checkInvariants(s)).toEqual([]);
  });

  it('loads the v1 fixture through every migration', () => {
    const res = fromSaveFile(fixture);
    expect(res.ok && res.state.companies[0]!.name).toBe('Selene Rock Co');
  });

  it('a version-1 save gains a trip counter that starts above every id it holds', () => {
    const res = fromSaveFile(fixture);
    // Rivals founded on load take ids after it, so compare with the id counter the save held.
    expect(res.ok && res.state.nextTripId).toBe((fixture.state as { nextId: number }).nextId);
  });
});

describe('IndexedDB slots', () => {
  it('rotates autosaves auto-0..2 and loads the newest', async () => {
    const name = freshDbName();
    const store = createIdbSaveStore(name);
    for (const t of [10, 20, 30, 40]) await store.writeAuto(toSaveFile(foundedState(1), t));
    const latest = await store.loadLatestValid();
    expect(latest?.savedAtRealMs).toBe(40);
    const db = await openDB(name);
    expect(((await db.get('saves', 'auto-0')) as SaveFile).savedAtRealMs).toBe(40);
    db.close();
  });

  it('falls back to the previous valid autosave', async () => {
    const name = freshDbName();
    const store = createIdbSaveStore(name);
    for (const t of [10, 20, 30]) await store.writeAuto(toSaveFile(foundedState(1), t));
    const db = await openDB(name);
    await db.put('saves', '{"format":"pmo-save",', 'auto-2');
    db.close();
    expect((await store.loadLatestValid())?.savedAtRealMs).toBe(20);
  });

  it('keeps manual slots and lists them', async () => {
    const store = createIdbSaveStore(freshDbName());
    await store.writeManual(2, toSaveFile(foundedState(1), 5));
    expect((await store.readManual(2))?.savedAtRealMs).toBe(5);
    expect(await store.readManual(3)).toBeNull();
    expect(await store.list()).toEqual([
      { slot: 'manual-2', savedAtRealMs: 5, tick: 1, company: 'Selene Rock Co' },
    ]);
  });
});

describe('export codes', () => {
  it('round-trips and rejects junk', async () => {
    const file = toSaveFile(foundedState(), 7);
    const code = await encodeExportCode(file);
    expect(code.startsWith('PMO1.')).toBe(true);
    const back = await decodeExportCode(code);
    expect(back.ok && back.file).toEqual(file);
    expect(await decodeExportCode('hello')).toEqual({ ok: false, error: 'BAD_PREFIX' });
    expect(await decodeExportCode('PMO1.@@@')).toEqual({ ok: false, error: 'BAD_DATA' });
  });
});

describe('the paused flag', () => {
  it('paused round-trips and is not in the checksum', () => {
    const s = createGame(42, { rivals: false });
    const file = toSaveFile(s, 1, true);
    expect(file.paused).toBe(true);
    const loaded = fromSaveFile(file);
    expect(loaded.ok && loaded.paused).toBe(true);
    const flipped = fromSaveFile({ ...file, paused: false });
    expect(flipped.ok && flipped.paused).toBe(false);
    const missing: Partial<SaveFile> = { ...file };
    delete missing.paused;
    const old = fromSaveFile(missing);
    expect(old.ok && old.paused).toBe(false);
  });
});
