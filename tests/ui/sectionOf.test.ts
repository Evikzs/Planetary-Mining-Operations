import { describe, expect, it } from 'vitest';
import { sectionOfPick } from '../../src/ui/shell/sectionOf';

const w = { plots: [{ id: 5, sectionId: 3 }], buildings: [{ id: 9, plotId: 5 }] };
const moving = { trips: [{ id: 2, sectionId: 4 }], hauls: [{ id: 2, hops: [6, 7, 8] }] };

describe('sectionOfPick', () => {
  it('finds the section of a plot, a building, a section and a bus', () => {
    expect(sectionOfPick({ kind: 'plot', id: 5 }, w, moving)).toBe(3);
    expect(sectionOfPick({ kind: 'building', id: 9 }, w, moving)).toBe(3);
    expect(sectionOfPick({ kind: 'section', id: 7 }, w, moving)).toBe(7);
    expect(sectionOfPick({ kind: 'rover', id: 2 }, w, moving)).toBe(4);
    expect(sectionOfPick({ kind: 'plot', id: 99 }, w, moving)).toBeNull();
    expect(sectionOfPick({ kind: 'rover', id: 99 }, w, moving)).toBeNull();
    expect(sectionOfPick({ kind: 'rover', id: 2 }, w, undefined)).toBeNull();
  });

  it('takes a hauler for the section it left', () => {
    expect(sectionOfPick({ kind: 'hauler', id: 2 }, w, moving)).toBe(6);
    expect(sectionOfPick({ kind: 'hauler', id: 99 }, w, moving)).toBeNull();
  });
});
