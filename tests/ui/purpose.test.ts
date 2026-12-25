import { describe, expect, it } from 'vitest';
import { BUILDINGS, type BuildingTypeId } from '../../src/data/buildings';
import { purposeText } from '../../src/ui/tabs/BuildTab';

const plot = {
  id: 0,
  sectionId: 0,
  kind: 'build' as const,
  dir: [0, 1, 0] as [number, number, number],
  deposit: null,
};

describe('what a building is for', () => {
  it.each<[BuildingTypeId, string]>([
    ['researchLab', 'Makes 3 research points an hour with a full crew.'],
    [
      'patentLab',
      'Makes 4 research points an hour with a full crew. They count double toward a patent.',
    ],
    ['clinic', 'Looks after 120 people. A section needs it above 60.'],
    ['recreationCentre', 'Has room for 160 people. A section needs it above 60.'],
    ['trainingCentre', 'Teaches 6 people at a time.'],
    ['arcology', 'Houses 320 people.'],
    ['solarArray', ''],
  ])('%s', (type, text) => {
    expect(purposeText(BUILDINGS[type], plot) ?? '').toBe(text);
  });
});
