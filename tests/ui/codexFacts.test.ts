import { describe, expect, it } from 'vitest';
import { CODEX } from '../../src/data/codex';
import { codexFacts } from '../../src/ui/tabs/codexFacts';

describe('codex facts', () => {
  it('a good lists its price, who makes it and who uses it', () => {
    expect(codexFacts('good.steel')).toEqual([
      { label: 'Base price', value: 'LM 400.00/t' },
      { label: 'Made by', value: 'Smelter' },
      // An arcology takes steel.
      { label: 'Used by', value: 'Assembly works, Construction' },
    ]);
    expect(codexFacts('good.oxygen')).toContainEqual({
      label: 'Used by',
      value: 'Residents',
    });
    expect(codexFacts('good.electronics')).toContainEqual({
      label: 'Made by',
      value: 'Bought on the market',
    });
  });

  it('a building lists its cost, crew, power and work', () => {
    expect(codexFacts('building.mine')).toEqual([
      { label: 'Cost', value: 'LM 6,000.00, 20 t Prefab structures, 2 t Machinery' },
      { label: 'Jobs per shift', value: '6 miners, 1 technician' },
      { label: 'Power', value: '−250 kW' },
      { label: 'Extracts', value: 'Ilmenite, Anorthite, KREEP ore' },
    ]);
    expect(codexFacts('building.solarArray')).toContainEqual({ label: 'Power', value: '+400 kW' });
    expect(codexFacts('building.smelter')).toContainEqual({
      label: 'Recipes',
      value: 'Steel, Titanium alloy, Aluminium, Glass, Sintered concrete',
    });
  });

  it('mechanics show their numbers from the data, not from the text', () => {
    expect(codexFacts('mech.auctions')).toEqual([
      { label: 'Listing fee', value: 'LM 2,000.00' },
      { label: 'Reserve', value: 'LM 30,000.00' },
      { label: 'Runs for', value: '3 h' },
    ]);
    expect(codexFacts('concept.interest')).toEqual([
      {
        label: 'Rate a month',
        value: 'AAA 2.2%, AA 2.4%, A 2.7%, BBB 3.2%, BB 4%, B 5.5%, CCC 8%',
      },
    ]);
    const bodies = Object.values(CODEX)
      .map((e) => e.body)
      .join(' ');
    expect(bodies).not.toMatch(/LM 2,000|LM 30,000|2\.7%|5\.5%/);
  });

  it('research, patents and licences show what they cost and bring', () => {
    expect(codexFacts('mech.research')).toEqual([
      {
        label: 'Points for a node',
        value: 'Tier 1: 300, tier 2: 700, tier 3: 1,500, tier 4: 3,000, tier 5: 6,000',
      },
      { label: 'Research lab', value: '72 points a day' },
      { label: 'Patent lab', value: '96 points a day' },
    ]);
    expect(codexFacts('mech.patents')).toEqual([
      { label: 'Can be patented', value: '16 of 50 nodes' },
      { label: 'Runs for', value: '720 d' },
    ]);
    expect(codexFacts('mech.licences')).toEqual([
      { label: 'Price', value: 'LM 30.00 for each point the node costs' },
      { label: 'Royalty', value: '10% of the price a month' },
      { label: 'Points for the holder', value: '1 for each LM 200.00' },
    ]);
  });

  it('haulers, skills, training and care show theirs', () => {
    expect(codexFacts('mech.haulers')).toEqual([
      { label: 'Hauler rover', value: 'LM 4,000.00, 2 t Machinery. Carries 20 t.' },
      {
        label: 'Hauler drone',
        value: 'LM 9,000.00, 1 t Machinery, 1 t Electronics. Carries 3 t.',
      },
      { label: 'Room in a garage', value: '2, and 1 more for each level' },
    ]);
    expect(codexFacts('mech.skills')).toEqual([
      {
        label: 'Wage a day',
        value:
          'Miner LM 90.00, technician LM 130.00, engineer LM 200.00, scientist LM 220.00, pilot LM 160.00, crew member LM 110.00',
      },
      { label: 'Levels', value: '1 to 5' },
      { label: 'Output', value: '+10% for each level above 1' },
    ]);
    expect(codexFacts('mech.training')).toEqual([
      { label: 'Next level', value: 'LM 1,000.00 and 1 d for each level reached' },
      { label: 'Another skill', value: 'LM 2,500.00, 2 d' },
      { label: 'Seats in a centre', value: '6' },
    ]);
    expect(codexFacts('mech.care')).toEqual([
      { label: 'Needed past', value: '60 people' },
      { label: 'A clinic serves', value: '120 people' },
      { label: 'A recreation centre serves', value: '160 people' },
      { label: 'Morale at stake', value: 'Medical care 8, recreation 6' },
    ]);
  });

  it('other entries have no data table', () => {
    expect(codexFacts('mech.sections')).toEqual([]);
  });
});
